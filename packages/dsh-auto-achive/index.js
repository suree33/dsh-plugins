/**
 * Host half of dsh-auto-achive.
 *
 * Periodically archives ordinary Sessions whose last activity (latest human
 * input, creation, or manual unarchive) is older than the configured inactivity
 * period. Active work is never stopped: the workspace registry refuses to
 * archive a Session with running work and this plugin skips that Session until
 * a later scan. Manual unarchive times are stored in a small plugin-owned
 * storage domain so an unarchived Session gets a fresh grace period across Host
 * restarts.
 */

import { defineDomain, domainTable } from "@deepseek-ai/dsh-storage-domain";
import Schema from "@deepseek-ai/schemastery";
import { z } from "zod";

import {
  DEFAULT_INACTIVITY_DAYS,
  DEFAULT_SCAN_INTERVAL_MINUTES,
  MAX_INACTIVITY_DAYS,
  MAX_SCAN_INTERVAL_MINUTES,
  MIN_INACTIVITY_DAYS,
  MIN_SCAN_INTERVAL_MINUTES,
} from "./lib/auto-archive.js";
import { scanSessions } from "./lib/scan.js";

/** Loader entry name for diagnostics. */
export const name = "auto-archive";

/** Host services the scanner needs before it can activate. */
export const inject = [
  "workspaceRegistry",
  "sessionQuery",
  "sessionProjections",
  "sessions",
  "storageDomain",
  "timer",
];

/** Validated plugin configuration; both fields are editable from the Plugins page without a reload. */
export const Config = Schema.object({
  inactivityDays: Schema.number()
    .step(1)
    .min(MIN_INACTIVITY_DAYS)
    .max(MAX_INACTIVITY_DAYS)
    .default(DEFAULT_INACTIVITY_DAYS)
    .volatile(),
  scanIntervalMinutes: Schema.number()
    .step(1)
    .min(MIN_SCAN_INTERVAL_MINUTES)
    .max(MAX_SCAN_INTERVAL_MINUTES)
    .default(DEFAULT_SCAN_INTERVAL_MINUTES)
    .volatile(),
});

const autoArchiveDomain = defineDomain({
  name: "auto_archive",
  version: 1,
  tables: {
    unarchived: domainTable(z.object({ at: z.number() })),
  },
});

const ACTIVITY_KEYS = new Set(["sessionListMetadata"]);

const describeError = (error) =>
  error instanceof Error ? error.message : String(error);

/**
 * Read the exact activity metadata without attaching an Agent. Live Sessions
 * answer from memory; cold Sessions open one prepared observation of their log.
 */
const observeActivity = async (ctx, sessionId, signal) => {
  const live = ctx.sessions.get(sessionId);
  if (live !== undefined) {
    return ctx.sessionQuery.getListMetadata(live);
  }
  let observation;
  try {
    observation = await ctx.sessionQuery.observeSession(sessionId, {
      projectionMode: "all",
      signal,
    });
    return observation?.projections?.values?.sessionListMetadata;
  } finally {
    if (observation !== undefined) {
      try {
        observation[Symbol.dispose]?.();
      } catch {
        // Disposing a prepared observation is best-effort cache accounting.
      }
    }
  }
};

/**
 * Drop a stored unarchive timestamp once a newer human prompt supersedes it.
 * Only deletes a value that is still the one observed, so a concurrent
 * unarchive write is not overwritten.
 */
const pruneGrace = async (table, sessionId, storedAt, lastPromptAt) => {
  if (typeof storedAt !== "number" || typeof lastPromptAt !== "number") {
    return;
  }
  if (lastPromptAt < storedAt) {
    return;
  }
  try {
    if (table.get(sessionId)?.at === storedAt) {
      await table.delete(sessionId);
    }
  } catch {
    // Cleanup is optional; a failed delete leaves an entry that the next scan retries.
  }
};

/**
 * Open the plugin storage, register the unarchive grace listener, and run the
 * startup scan followed by the configured interval.
 * @param ctx - Host plugin context.
 * @param config - Validated volatile configuration.
 */
export const apply = async (ctx, config) => {
  const domain = await ctx.storageDomain.open(autoArchiveDomain);
  ctx.effect(() => () => domain.close(), "auto-archive: storage domain");
  const table = domain.table("unarchived");

  // A custom configuration page ships in client.js; disable Settings' auto-generated page.
  ctx.inject(["settings"], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber));
  });

  // Record manual unarchive time before the archive flag is removed. A failure
  // must never block the user's unarchive, so it is logged and swallowed.
  ctx.on("workspace/session-unarchiving", async ({ sessionId }) => {
    try {
      await table.put(sessionId, { at: Date.now() });
    } catch (error) {
      ctx.logger.warn(
        `auto-archive: could not record unarchive time for session "${sessionId}": ${describeError(error)}`
      );
    }
  });

  // Archival (automatic or manual) supersedes an earlier unarchive grace
  // timestamp. The registry dispatches this follow-up inside its serialized
  // write queue, so a later unarchive cannot interleave with this cleanup.
  ctx.on("workspace/session-archived", async ({ sessionId }) => {
    try {
      if (table.get(sessionId) !== undefined) {
        await table.delete(sessionId);
      }
    } catch (error) {
      ctx.logger.warn(
        `auto-archive: could not clear unarchive time for session "${sessionId}": ${describeError(error)}`
      );
    }
  });

  let disposed = false;
  let timer;
  let active;
  let scanning = false;
  const lifetime = new AbortController();

  const intervalMs = () =>
    Math.max(1, Math.round(config.scanIntervalMinutes.get() * 60_000));

  const arm = (delay) => {
    if (disposed) {
      return;
    }
    if (timer !== undefined) {
      timer();
      timer = undefined;
    }
    timer = ctx.timeout(() => {
      timer = undefined;
      startScan();
    }, delay);
  };

  const runCycle = async () => {
    scanning = true;
    try {
      await scanSessions({
        inactivityDays: config.inactivityDays.get(),
        listSessions: (signal) => ctx.sessionQuery.listSessions(signal),
        getLiveMetadata: (sessionId) => {
          const live = ctx.sessions.get(sessionId);
          return live === undefined
            ? undefined
            : ctx.sessionQuery.getListMetadata(live);
        },
        getCachedMetadata: (header) =>
          ctx.sessionProjections.getProjectionsFromCache(header, ACTIVITY_KEYS)
            ?.values?.sessionListMetadata,
        observeMetadata: (sessionId, signal) =>
          observeActivity(ctx, sessionId, signal),
        getArchivedSessionIds: () => ctx.workspaceRegistry.archivedSessionIds,
        getPinnedSessionIds: () => ctx.workspaceRegistry.pinnedSessionIds,
        getGraceAt: (sessionId) => table.get(sessionId)?.at,
        pruneGrace: (sessionId, storedAt, lastPromptAt) =>
          pruneGrace(table, sessionId, storedAt, lastPromptAt),
        archiveSession: (sessionId) =>
          ctx.workspaceRegistry.archiveSession(sessionId),
        isStopped: () => disposed,
        signal: lifetime.signal,
        logger: ctx.logger,
      });
    } catch (error) {
      if (!disposed && !lifetime.signal.aborted) {
        ctx.logger.warn(`auto-archive: scan failed: ${describeError(error)}`);
      }
    } finally {
      scanning = false;
      if (!disposed) {
        try {
          arm(intervalMs());
        } catch (error) {
          ctx.logger.warn(
            `auto-archive: could not schedule the next scan: ${describeError(error)}`
          );
        }
      }
    }
  };

  const runTrackedCycle = async () => {
    try {
      await runCycle();
    } catch (error) {
      ctx.logger.warn(`auto-archive: scan failed: ${describeError(error)}`);
    } finally {
      active = undefined;
    }
  };

  const startScan = () => {
    if (disposed || scanning) {
      return;
    }
    active = runTrackedCycle();
  };

  // Volatile configuration changes take effect on the next scheduled scan
  // without reloading the plugin. A scan already running reschedules itself.
  ctx.on("loader/volatile-update", () => {
    if (!scanning && !disposed) {
      arm(intervalMs());
    }
  });

  ctx.effect(
    () => () => {
      disposed = true;
      lifetime.abort();
      if (timer !== undefined) {
        timer();
        timer = undefined;
      }
      return active;
    },
    "auto-archive: scanner"
  );

  arm(0);
};
