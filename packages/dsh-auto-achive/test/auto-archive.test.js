import assert from "node:assert/strict";
import test from "node:test";

import {
  DAY_MS,
  lastActivityAt,
  normalizeMetadata,
  shouldArchive,
  visibleChangeRequestUrls,
} from "../lib/auto-archive.js";

const NOW = 1_800_000_000_000;

const header = (overrides = {}) => ({
  id: "session-1",
  createdAt: NOW - 10 * DAY_MS,
  ...overrides,
});

const metadata = (overrides = {}) => ({
  blank: false,
  lastPromptAt: NOW - 3 * DAY_MS,
  ...overrides,
});

const decision = (overrides = {}) =>
  shouldArchive({
    header: header(),
    metadata: metadata(),
    archived: false,
    pinned: false,
    now: NOW,
    inactivityDays: 3,
    ...overrides,
  });

test("archives exactly at the threshold, including equality", () => {
  assert.equal(decision(), true);
});

test("keeps a session one millisecond short of the threshold", () => {
  assert.equal(
    decision({ metadata: metadata({ lastPromptAt: NOW - 3 * DAY_MS + 1 }) }),
    false
  );
});

test("uses creation time when there is no human prompt.", () => {
  const noPrompt = { blank: false, lastPromptAt: null };
  assert.equal(
    decision({
      header: header({ createdAt: NOW - 3 * DAY_MS }),
      metadata: noPrompt,
    }),
    true
  );
  assert.equal(
    decision({
      header: header({ createdAt: NOW - 3 * DAY_MS + 1 }),
      metadata: noPrompt,
    }),
    false
  );
});

test("uses the newest of creation time, human prompt, and manual unarchive", () => {
  assert.equal(lastActivityAt(100, { lastPromptAt: 200 }, 150), 200);
  assert.equal(lastActivityAt(100, { lastPromptAt: null }, 150), 150);
  assert.equal(lastActivityAt(100, { lastPromptAt: 50 }, undefined), 100);
});

test("manual unarchive gives a fresh inactivity period", () => {
  assert.equal(decision({ unarchivedAt: NOW - 2 * DAY_MS }), false);
  assert.equal(decision({ unarchivedAt: NOW - 3 * DAY_MS }), true);
});

test("skips archived, pinned, blank, and non-ordinary sessions", () => {
  assert.equal(decision({ archived: true }), false);
  assert.equal(decision({ pinned: true }), false);
  assert.equal(decision({ metadata: metadata({ blank: true }) }), false);
  assert.equal(decision({ header: header({ origin: "subagent" }) }), false);
  assert.equal(decision({ header: header({ origin: "side" }) }), false);
});

test("allows ordinary forks and rewind children", () => {
  assert.equal(decision({ header: header({ parentSession: "source" }) }), true);
  assert.equal(
    decision({ header: header({ origin: "rewind", parentSession: "source" }) }),
    true
  );
});

test("skips sessions whose activity metadata is missing or malformed", () => {
  assert.equal(normalizeMetadata(undefined), undefined);
  assert.equal(decision({ metadata: null }), false);
  assert.equal(decision({ metadata: { blank: false } }), false);
  assert.equal(
    decision({ metadata: { blank: false, lastPromptAt: Number.NaN } }),
    false
  );
  assert.equal(
    decision({ metadata: { blank: "false", lastPromptAt: null } }),
    false
  );
  assert.equal(
    normalizeMetadata({ blank: true, lastPromptAt: null })?.blank,
    true
  );
});

test("rejects invalid thresholds and clocks instead of archiving", () => {
  assert.equal(decision({ inactivityDays: 0 }), false);
  assert.equal(decision({ inactivityDays: -1 }), false);
  assert.equal(decision({ now: Number.NaN }), false);
});

test("does not archive before the configured day count elapses", () => {
  const almost = metadata({ lastPromptAt: NOW - 3 * DAY_MS + 60_000 });
  assert.equal(decision({ metadata: almost }), false);
  assert.equal(decision({ metadata: almost, inactivityDays: 2 }), true);
});

test("uses the merged threshold only when all linked change requests are merged", () => {
  const dayOld = metadata({ lastPromptAt: NOW - DAY_MS });
  assert.equal(
    decision({
      metadata: dayOld,
      mergedInactivityDays: 1,
      allChangeRequestsMerged: true,
    }),
    true
  );
  assert.equal(
    decision({
      metadata: metadata({ lastPromptAt: NOW - DAY_MS + 1 }),
      mergedInactivityDays: 1,
      allChangeRequestsMerged: true,
    }),
    false
  );
  assert.equal(
    decision({
      metadata: dayOld,
      mergedInactivityDays: 1,
      allChangeRequestsMerged: false,
    }),
    false
  );
});

test("keeps the earlier threshold when the merged period is longer and ignores invalid merged days", () => {
  const dayOld = metadata({ lastPromptAt: NOW - DAY_MS });
  assert.equal(
    decision({
      metadata: dayOld,
      inactivityDays: 3,
      mergedInactivityDays: 10,
      allChangeRequestsMerged: true,
    }),
    false
  );
  assert.equal(
    decision({
      metadata: metadata({ lastPromptAt: NOW - 3 * DAY_MS }),
      mergedInactivityDays: 10,
      allChangeRequestsMerged: true,
    }),
    true
  );
  assert.equal(
    decision({
      metadata: dayOld,
      mergedInactivityDays: 0,
      allChangeRequestsMerged: true,
    }),
    false
  );
  assert.equal(
    decision({
      metadata: metadata({ lastPromptAt: NOW - 3 * DAY_MS }),
      mergedInactivityDays: Number.NaN,
      allChangeRequestsMerged: true,
    }),
    true
  );
});

test("lists visible change request URLs and rejects malformed binding data", () => {
  assert.deepEqual(
    visibleChangeRequestUrls([
      { url: "https://example.test/pull/1", dismissed: false },
      { url: "https://example.test/pull/2", dismissed: true },
      { url: "https://example.test/pull/3", dismissed: false },
    ]),
    ["https://example.test/pull/1", "https://example.test/pull/3"]
  );
  assert.deepEqual(visibleChangeRequestUrls([]), []);
  assert.equal(visibleChangeRequestUrls(undefined), undefined);
  assert.equal(
    visibleChangeRequestUrls([
      { url: "https://example.test/pull/1", dismissed: "no" },
    ]),
    undefined
  );
  assert.equal(visibleChangeRequestUrls([null]), undefined);
});
