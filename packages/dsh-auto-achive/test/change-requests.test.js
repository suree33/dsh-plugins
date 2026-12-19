import assert from "node:assert/strict";
import test from "node:test";

import { allChangeRequestsMerged } from "../lib/change-requests.js";

const URL_1 = "https://example.test/pull/1";
const URL_2 = "https://example.test/pull/2";

const fakeForge = ({ states = new Map(), latest = new Map() } = {}) => {
  const listeners = new Map();
  const refreshed = [];
  const disposed = [];
  let nextId = 0;

  const forge = {
    changeRequestFromUrl(url) {
      const match = /^https:\/\/example\.test\/pull\/(?<number>\d+)$/u.exec(
        url
      );

      return match === null
        ? undefined
        : {
            number: Number(match.groups.number),
            repository: {
              forge: "github",
              host: "example.test",
              name: "repo",
              owner: "owner",
            },
          };
    },
    changeRequestUrl(ref) {
      return `https://example.test/pull/${ref.number}`;
    },
    latest(ref) {
      return latest.get(ref.number);
    },
    watchBrief(ref, listener) {
      const id = nextId;
      nextId += 1;
      const forNumber = listeners.get(ref.number) ?? new Map();
      forNumber.set(id, listener);
      listeners.set(ref.number, forNumber);

      return () => {
        disposed.push(id);
        forNumber.delete(id);
      };
    },
    refresh(ref) {
      refreshed.push(ref.number);
      const state = states.get(ref.number);

      if (state === undefined) {
        return;
      }

      const forNumber = listeners.get(ref.number);

      if (forNumber === undefined) {
        return;
      }

      for (const listener of forNumber.values()) {
        if (state === "failure") {
          listener({
            failure: { code: "unavailable", message: "failed" },
            fetchedAt: 0,
            key: "key",
          });
        } else {
          listener({
            brief: {
              ref,
              state,
              checksRollup: "none",
              draft: false,
              mergeability: "mergeable",
              reviewDecision: "none",
              title: "title",
              url: forge.changeRequestUrl(ref),
            },
            fetchedAt: 0,
            key: "key",
          });
        }
      }
    },
  };

  return { disposed, forge, refreshed };
};

test("returns true only when every linked change request is merged", async () => {
  const { disposed, forge, refreshed } = fakeForge({
    states: new Map([
      [1, "merged"],
      [2, "merged"],
    ]),
  });

  assert.equal(
    await allChangeRequestsMerged(forge, [URL_1, URL_2], { timeoutMs: 100 }),
    true
  );
  assert.deepEqual(refreshed, [1, 2]);
  assert.equal(disposed.length, 2);
});

test("returns false when any linked change request is open, closed, or unreadable", async () => {
  const open = fakeForge({
    states: new Map([
      [1, "merged"],
      [2, "open"],
    ]),
  });

  assert.equal(
    await allChangeRequestsMerged(open.forge, [URL_1, URL_2], {
      timeoutMs: 100,
    }),
    false
  );
  assert.equal(open.disposed.length, 2);

  const failure = fakeForge({ states: new Map([[1, "failure"]]) });

  assert.equal(
    await allChangeRequestsMerged(failure.forge, [URL_1], { timeoutMs: 100 }),
    false
  );
  assert.equal(failure.disposed.length, 1);
});

test("reuses a merged terminal snapshot without watching or polling", async () => {
  const { disposed, forge, refreshed } = fakeForge({
    latest: new Map([
      [1, { fetchedAt: 0, key: "key", snapshot: { state: "merged" } }],
    ]),
  });

  assert.equal(
    await allChangeRequestsMerged(forge, [URL_1], { timeoutMs: 100 }),
    true
  );
  assert.deepEqual(refreshed, []);
  assert.deepEqual(disposed, []);
});

test("returns false for unknown or missing URLs and empty lists", async () => {
  const { forge, refreshed } = fakeForge();

  assert.equal(
    await allChangeRequestsMerged(forge, [], { timeoutMs: 100 }),
    false
  );
  assert.equal(
    await allChangeRequestsMerged(forge, ["https://unknown.test/1"], {
      timeoutMs: 100,
    }),
    false
  );
  assert.equal(
    await allChangeRequestsMerged(undefined, [URL_1], { timeoutMs: 100 }),
    false
  );
  assert.deepEqual(refreshed, []);
});

test("stops waiting on cancellation or timeout and releases its watchers", async () => {
  const silent = fakeForge();
  const controller = new AbortController();

  const aborted = allChangeRequestsMerged(silent.forge, [URL_1], {
    signal: controller.signal,
    timeoutMs: 1000,
  });

  controller.abort();
  assert.equal(await aborted, false);
  assert.equal(silent.disposed.length, 1);

  const slow = fakeForge();
  const started = Date.now();

  assert.equal(
    await allChangeRequestsMerged(slow.forge, [URL_1], { timeoutMs: 10 }),
    false
  );
  assert.ok(Date.now() - started < 1000);
  assert.equal(slow.disposed.length, 1);
});
