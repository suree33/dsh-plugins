import assert from "node:assert/strict";
import test from "node:test";

import {
  DAY_MS,
  lastActivityAt,
  normalizeMetadata,
  shouldArchive,
} from "../lib/auto-archive.js";
import { scanSessions } from "../lib/scan.js";

const NOW = 1_800_000_000_000;

const ago = (days) => NOW - days * DAY_MS;

const rec = (id, { live = false, ...header } = {}) => ({
  header: { id, createdAt: ago(10), ...header },
  live,
});

const act = (lastPromptAt, extra = {}) => ({
  blank: false,
  lastPromptAt,
  ...extra,
});

const setup = () => {
  const archived = new Set();
  const pinned = new Set();
  const grace = new Map();
  const warnings = [];
  const infos = [];
  const archiveCalls = [];
  const pruneCalls = [];
  const options = {
    inactivityDays: 3,
    now: () => NOW,
    listSessions: async () => [],
    getLiveMetadata: () => {},
    getCachedMetadata: () => {},
    observeMetadata: async () => {},
    getArchivedSessionIds: () => [...archived],
    getPinnedSessionIds: () => [...pinned],
    getGraceAt: (id) => grace.get(id),
    pruneGrace: async (id, storedAt, lastPromptAt) => {
      pruneCalls.push([id, storedAt, lastPromptAt]);
      grace.delete(id);
    },
    archiveSession: async (id) => {
      archiveCalls.push(id);
      archived.add(id);
    },
    logger: {
      info: (line) => infos.push(line),
      warn: (line) => warnings.push(line),
    },
  };
  return {
    options,
    archived,
    pinned,
    grace,
    warnings,
    infos,
    archiveCalls,
    pruneCalls,
  };
};

test("archives eligible sessions and skips excluded ones", async () => {
  const t = setup();
  const liveMeta = new Map([
    ["old-live", act(ago(4))],
    ["active-1", act(ago(4))],
    ["recent-live", act(ago(1))],
  ]);
  const cacheMeta = new Map([
    ["old-cold", act(ago(4))],
    ["blank-cold", act(ago(4), { blank: true })],
    ["recent-cold", act(ago(1))],
    ["pinned-1", act(ago(4))],
    ["subagent-1", act(ago(4))],
    ["side-1", act(ago(4))],
    ["archived-1", act(ago(4))],
  ]);
  const exactMeta = new Map([
    ["old-live", act(ago(4))],
    ["old-cold", act(ago(4))],
    ["active-1", act(ago(4))],
  ]);
  t.options.listSessions = async () => [
    rec("old-live", { live: true }),
    rec("old-cold"),
    rec("active-1", { live: true }),
    rec("recent-live", { live: true }),
    rec("recent-cold"),
    rec("blank-cold"),
    rec("pinned-1"),
    rec("subagent-1", { origin: "subagent" }),
    rec("side-1", { origin: "side" }),
    rec("archived-1"),
  ];
  t.options.getLiveMetadata = (id) => liveMeta.get(id);
  t.options.getCachedMetadata = (header) => cacheMeta.get(header.id);
  t.options.observeMetadata = async (id) => exactMeta.get(id);
  t.options.getArchivedSessionIds = () => ["archived-1"];
  t.options.getPinnedSessionIds = () => ["pinned-1"];
  t.options.archiveSession = async (id) => {
    t.archiveCalls.push(id);
    if (id === "active-1") {
      const error = new Error("active");
      error.name = "WorkspaceActiveSessionError";
      throw error;
    }
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(t.archiveCalls, ["old-live", "old-cold", "active-1"]);
  assert.deepEqual(result.archivedIds, ["old-live", "old-cold"]);
  assert.equal(result.scanned, 10);
  assert.equal(result.skippedActive, 1);
  assert.equal(result.skippedUnknown, 0);
  assert.equal(t.warnings.length, 0);
  assert.match(t.infos.at(-1), /archived 2 /u);
});

test("rechecks a stale cache and reads legacy logs when cache metadata is absent", async () => {
  const t = setup();
  const cacheMeta = new Map([["stale-cold", act(ago(6))]]);
  const exactMeta = new Map([
    ["stale-cold", act(ago(1))],
    ["legacy-old", act(ago(5))],
    ["legacy-recent", act(ago(1))],
  ]);
  t.options.listSessions = async () => [
    rec("stale-cold"),
    rec("legacy-old"),
    rec("legacy-recent"),
  ];
  t.options.getCachedMetadata = (header) => cacheMeta.get(header.id);
  t.options.observeMetadata = async (id) => exactMeta.get(id);

  const result = await scanSessions(t.options);
  assert.deepEqual(t.archiveCalls, ["legacy-old"]);
  assert.deepEqual(result.archivedIds, ["legacy-old"]);
  assert.equal(result.skippedUnknown, 0);
});

test("a projection failure on one session does not stop the remaining scan", async () => {
  const t = setup();
  t.options.listSessions = async () => [
    rec("broken-live", { live: true }),
    rec("broken-cold"),
    rec("good-cold"),
  ];
  t.options.getLiveMetadata = (id) => {
    if (id === "broken-live") {
      throw new Error("projection failed");
    }
  };
  t.options.getCachedMetadata = (header) =>
    header.id === "broken-cold" || header.id === "good-cold"
      ? act(ago(4))
      : undefined;
  t.options.observeMetadata = async (id) => {
    if (id === "broken-cold") {
      throw new Error("observation failed");
    }
    return act(ago(4));
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(t.archiveCalls, ["good-cold"]);
  assert.deepEqual(result.archivedIds, ["good-cold"]);
  assert.equal(result.skippedUnknown, 2);
  assert.equal(t.warnings.length, 2);
  assert.match(
    t.warnings[0],
    /could not read activity for session "broken-live"/u
  );
  assert.match(
    t.warnings[1],
    /could not read activity for session "broken-cold"/u
  );
});

test("honors manual unarchive grace and prunes a grace superseded by a newer prompt", async () => {
  const t = setup();
  t.grace.set("grace-honored", ago(2));
  t.grace.set("grace-superseded", ago(5));
  t.options.listSessions = async () => [
    rec("grace-honored"),
    rec("grace-superseded"),
  ];
  t.options.getCachedMetadata = () => act(ago(4));
  t.options.observeMetadata = async () => act(ago(4));

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, ["grace-superseded"]);
  assert.deepEqual(t.pruneCalls, [["grace-superseded", ago(5), ago(4)]]);
  assert.equal(t.grace.has("grace-honored"), true);
  assert.equal(t.grace.has("grace-superseded"), false);
});

test("active-work skips and archive errors do not stop later sessions", async () => {
  const t = setup();
  t.options.listSessions = async () => [
    rec("active-1"),
    rec("failing-1"),
    rec("good-1"),
  ];
  t.options.getCachedMetadata = () => act(ago(4));
  t.options.observeMetadata = async () => act(ago(4));
  t.options.archiveSession = async (id) => {
    t.archiveCalls.push(id);
    if (id === "active-1") {
      const error = new Error("active");
      error.name = "WorkspaceActiveSessionError";
      throw error;
    }
    if (id === "failing-1") {
      throw new Error("boom");
    }
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(t.archiveCalls, ["active-1", "failing-1", "good-1"]);
  assert.deepEqual(result.archivedIds, ["good-1"]);
  assert.equal(result.skippedActive, 1);
  assert.equal(t.warnings.length, 1);
  assert.match(t.warnings[0], /failed to archive session "failing-1": boom/u);
});

test("stops before the next Session when asked to stop", async () => {
  const t = setup();
  let stopped = false;
  t.options.isStopped = () => stopped;
  t.options.listSessions = async () => [rec("first"), rec("second")];
  t.options.getCachedMetadata = () => act(ago(4));
  t.options.observeMetadata = async () => act(ago(4));
  t.options.archiveSession = async (id) => {
    t.archiveCalls.push(id);
    stopped = true;
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(t.archiveCalls, ["first"]);
  assert.deepEqual(result.archivedIds, ["first"]);
});

test("caps archived Session ids in the summary log", async () => {
  const t = setup();
  const records = Array.from({ length: 23 }, (_, index) =>
    rec(`s${index + 1}`)
  );
  t.options.listSessions = async () => records;
  t.options.getCachedMetadata = () => act(ago(4));
  t.options.observeMetadata = async () => act(ago(4));

  const result = await scanSessions(t.options);
  assert.equal(result.archivedIds.length, 23);
  assert.match(t.infos.at(-1), /… \(\+3 more\)/u);
});

// Guard the shared pure rules used above against accidental drift.
test("pure rules remain consistent with the scan test clock", () => {
  assert.equal(normalizeMetadata(act(ago(3)))?.lastPromptAt, ago(3));
  assert.equal(lastActivityAt(ago(10), act(ago(4)), ago(2)), ago(2));
  assert.equal(
    shouldArchive({
      header: rec("threshold").header,
      metadata: act(ago(3)),
      archived: false,
      pinned: false,
      unarchivedAt: undefined,
      now: NOW,
      inactivityDays: 3,
    }),
    true
  );
});
