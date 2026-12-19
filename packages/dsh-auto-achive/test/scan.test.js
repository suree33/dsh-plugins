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

const snap = (metadata, changeRequests = []) => ({
  changeRequests,
  metadata,
});

const setup = () => {
  const archived = new Set();
  const pinned = new Set();
  const grace = new Map();
  const warnings = [];
  const infos = [];
  const archiveCalls = [];
  const pruneCalls = [];
  const mergedChecks = [];

  const options = {
    inactivityDays: 3,
    mergedInactivityDays: 1,
    now: () => NOW,
    listSessions: async () => [],
    getLiveSnapshot: () => {},
    getCachedSnapshot: () => {},
    observeSnapshot: async () => {},
    areAllChangeRequestsMerged: async (urls) => {
      mergedChecks.push([...urls]);

      return false;
    },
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
    mergedChecks,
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
  t.options.getLiveSnapshot = (id) => snap(liveMeta.get(id));
  t.options.getCachedSnapshot = (header) => snap(cacheMeta.get(header.id));
  t.options.observeSnapshot = async (id) => snap(exactMeta.get(id));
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
  assert.equal(t.mergedChecks.length, 0);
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
  t.options.getCachedSnapshot = (header) =>
    header.id === "stale-cold" ? snap(cacheMeta.get(header.id)) : snap();
  t.options.observeSnapshot = async (id) => snap(exactMeta.get(id));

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
  t.options.getLiveSnapshot = (id) => {
    if (id === "broken-live") {
      throw new Error("projection failed");
    }
  };

  t.options.getCachedSnapshot = (header) =>
    header.id === "broken-cold" || header.id === "good-cold"
      ? snap(act(ago(4)))
      : snap();
  t.options.observeSnapshot = async (id) => {
    if (id === "broken-cold") {
      throw new Error("observation failed");
    }

    return snap(act(ago(4)));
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
  t.options.getCachedSnapshot = () => snap(act(ago(4)));
  t.options.observeSnapshot = async () => snap(act(ago(4)));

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
  t.options.getCachedSnapshot = () => snap(act(ago(4)));
  t.options.observeSnapshot = async () => snap(act(ago(4)));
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
  t.options.getCachedSnapshot = () => snap(act(ago(4)));
  t.options.observeSnapshot = async () => snap(act(ago(4)));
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
  t.options.getCachedSnapshot = () => snap(act(ago(4)));
  t.options.observeSnapshot = async () => snap(act(ago(4)));

  const result = await scanSessions(t.options);
  assert.equal(result.archivedIds.length, 23);
  assert.match(t.infos.at(-1), /… \(\+3 more\)/u);
});

test("archives early when every linked change request is merged", async () => {
  const t = setup();

  const bindings = [
    { dismissed: false, origin: "created", url: "https://example.test/pull/1" },
    {
      dismissed: false,
      origin: "referenced",
      url: "https://example.test/pull/2",
    },
  ];

  t.options.listSessions = async () => [rec("merged-crs")];
  t.options.getCachedSnapshot = () => snap(act(ago(1.5)), bindings);
  t.options.observeSnapshot = async () => snap(act(ago(1.5)), bindings);
  t.options.areAllChangeRequestsMerged = async (urls) => {
    t.mergedChecks.push([...urls]);

    return true;
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, ["merged-crs"]);
  assert.deepEqual(t.mergedChecks, [
    ["https://example.test/pull/1", "https://example.test/pull/2"],
  ]);
});

test("does not archive early when a linked change request is not merged", async () => {
  const t = setup();

  const bindings = [
    { dismissed: false, origin: "created", url: "https://example.test/pull/1" },
  ];

  t.options.listSessions = async () => [rec("open-cr")];
  t.options.getCachedSnapshot = () => snap(act(ago(1.5)), bindings);
  t.options.observeSnapshot = async () => snap(act(ago(1.5)), bindings);
  t.options.areAllChangeRequestsMerged = async (urls) => {
    t.mergedChecks.push([...urls]);

    return false;
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, []);
  assert.deepEqual(t.mergedChecks, [["https://example.test/pull/1"]]);
});

test("ignores change request state once the normal inactivity period is reached", async () => {
  const t = setup();

  const bindings = [
    { dismissed: false, origin: "created", url: "https://example.test/pull/1" },
  ];

  t.options.listSessions = async () => [rec("old-open-cr")];
  t.options.getCachedSnapshot = () => snap(act(ago(4)), bindings);
  t.options.observeSnapshot = async () => snap(act(ago(4)), bindings);
  t.options.areAllChangeRequestsMerged = async () => {
    throw new Error("must not be called");
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, ["old-open-cr"]);
  assert.equal(t.warnings.length, 0);
});

test("does not apply the merged threshold when no change request is visibly linked", async () => {
  const t = setup();

  const bindings = [
    { dismissed: true, origin: "created", url: "https://example.test/pull/1" },
  ];

  t.options.listSessions = async () => [rec("no-visible-cr")];
  t.options.getCachedSnapshot = () => snap(act(ago(1.5)), bindings);
  t.options.observeSnapshot = async () => snap(act(ago(1.5)), bindings);
  t.options.areAllChangeRequestsMerged = async () => {
    throw new Error("must not be called");
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, []);
  assert.equal(t.warnings.length, 0);
});

test("checks the exact bindings from the log before archiving early", async () => {
  const t = setup();

  t.options.listSessions = async () => [rec("stale-bindings")];
  t.options.getCachedSnapshot = () => ({
    metadata: act(ago(1.5)),
  });
  t.options.observeSnapshot = async () =>
    snap(act(ago(1.5)), [
      {
        dismissed: false,
        origin: "created",
        url: "https://example.test/pull/3",
      },
    ]);
  t.options.areAllChangeRequestsMerged = async (urls) => {
    t.mergedChecks.push([...urls]);

    return false;
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, []);
  assert.deepEqual(t.mergedChecks, [["https://example.test/pull/3"]]);
});

test("does not check change request state when the exact activity is recent", async () => {
  const t = setup();

  const bindings = [
    { dismissed: false, origin: "created", url: "https://example.test/pull/1" },
  ];

  t.options.listSessions = async () => [rec("stale-activity")];
  t.options.getCachedSnapshot = () => snap(act(ago(1.5)), bindings);
  t.options.observeSnapshot = async () => snap(act(ago(0.5)), bindings);
  t.options.areAllChangeRequestsMerged = async () => {
    throw new Error("must not be called");
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, []);
  assert.equal(t.warnings.length, 0);
});

test("logs a change request check failure and continues the scan", async () => {
  const t = setup();

  const bindings = [
    { dismissed: false, origin: "created", url: "https://example.test/pull/1" },
  ];

  t.options.listSessions = async () => [rec("failing-cr"), rec("good-cr")];
  t.options.getCachedSnapshot = () => snap(act(ago(1.5)), bindings);
  t.options.observeSnapshot = async () => snap(act(ago(1.5)), bindings);
  t.options.areAllChangeRequestsMerged = async (urls) => {
    t.mergedChecks.push([...urls]);

    if (t.mergedChecks.length === 1) {
      throw new Error("forge unavailable");
    }

    return true;
  };

  const result = await scanSessions(t.options);
  assert.deepEqual(result.archivedIds, ["good-cr"]);
  assert.equal(t.warnings.length, 1);
  assert.match(
    t.warnings[0],
    /could not check change requests for session "failing-cr"/u
  );
});

test("pure rules remain consistent with the scan test clock", () => {
  assert.equal(normalizeMetadata(act(ago(3)))?.lastPromptAt, ago(3));
  assert.equal(lastActivityAt(ago(10), act(ago(4)), ago(2)), ago(2));
  assert.equal(
    shouldArchive({
      header: rec("threshold").header,
      metadata: act(ago(3)),
      archived: false,
      pinned: false,
      now: NOW,
      inactivityDays: 3,
    }),
    true
  );
  assert.equal(
    shouldArchive({
      header: rec("merged-threshold").header,
      metadata: act(ago(1)),
      archived: false,
      pinned: false,
      now: NOW,
      inactivityDays: 3,
      mergedInactivityDays: 1,
      allChangeRequestsMerged: true,
    }),
    true
  );
});
