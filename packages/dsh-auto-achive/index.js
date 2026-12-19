import { defineDomain, domainTable } from "@deepseek-ai/dsh-storage-domain";
import Schema from "@deepseek-ai/schemastery";
import { z } from "zod";

import {
  DEFAULT_INACTIVITY_DAYS,
  DEFAULT_MERGED_INACTIVITY_DAYS,
  DEFAULT_SCAN_INTERVAL_MINUTES,
  MAX_INACTIVITY_DAYS,
  MAX_MERGED_INACTIVITY_DAYS,
  MAX_SCAN_INTERVAL_MINUTES,
  MIN_INACTIVITY_DAYS,
  MIN_MERGED_INACTIVITY_DAYS,
  MIN_SCAN_INTERVAL_MINUTES,
} from "./lib/auto-archive.js";
import { allChangeRequestsMerged } from "./lib/change-requests.js";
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

/** Validated plugin configuration; every field is editable from the Plugins page without a reload. */
export const Config = Schema.object({
  inactivityDays: Schema.number()
    .step(1)
    .min(MIN_INACTIVITY_DAYS)
    .max(MAX_INACTIVITY_DAYS)
    .default(DEFAULT_INACTIVITY_DAYS)
    .volatile(),
  mergedInactivityDays: Schema.number()
    .step(1)
    .min(MIN_MERGED_INACTIVITY_DAYS)
    .max(MAX_MERGED_INACTIVITY_DAYS)
    .default(DEFAULT_MERGED_INACTIVITY_DAYS)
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

const ACTIVITY_KEYS = new Set(["sessionListMetadata", "forgeChangeRequests"]);

const describeError = (error) =>
  error instanceof Error ? error.message : String(error);

const disposeObservation = (observation) => {
  try {
    observation[Symbol.dispose]?.();

    return true;
  } catch {
    return false;
  }
};

const hasChangeRequestProjection = (ctx) => {
  try {
    return ctx.sessionProjections.summaryKeys().has("forgeChangeRequests");
  } catch {
    return false;
  }
};

const snapshotFromValues = (ctx, values) => ({
  metadata: values?.sessionListMetadata,
  changeRequests: hasChangeRequestProjection(ctx)
    ? values?.forgeChangeRequests
    : [],
});

const readLiveSnapshot = (ctx, sessionId) => {
  const live = ctx.sessions.get(sessionId);

  return live === undefined
    ? undefined
    : snapshotFromValues(
        ctx,
        ctx.sessionProjections.getProjections(live, ACTIVITY_KEYS).values
      );
};

const readCachedSnapshot = (ctx, header) =>
  snapshotFromValues(
    ctx,
    ctx.sessionProjections.getProjectionsFromCache(header, ACTIVITY_KEYS)
      ?.values
  );

const observeSnapshot = async (ctx, sessionId, signal) => {
  const live = ctx.sessions.get(sessionId);

  if (live !== undefined) {
    return readLiveSnapshot(ctx, sessionId);
  }

  let observation;

  try {
    observation = await ctx.sessionQuery.observeSession(sessionId, {
      projectionMode: "all",
      signal,
    });

    return snapshotFromValues(ctx, observation?.projections?.values);
  } finally {
    if (observation !== undefined) {
      disposeObservation(observation);
    }
  }
};

const pruneGrace = async (table, sessionId, storedAt, lastPromptAt) => {
  if (!Number.isFinite(storedAt) || !Number.isFinite(lastPromptAt)) {
    return false;
  }

  if (lastPromptAt < storedAt) {
    return false;
  }

  if (table.get(sessionId)?.at !== storedAt) {
    return false;
  }

  try {
    await table.delete(sessionId);

    return true;
  } catch {
    return false;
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

  ctx.inject(["settings"], (scope) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber));
  });

  ctx.on("workspace/session-unarchiving", async ({ sessionId }) => {
    try {
      await table.put(sessionId, { at: Date.now() });
    } catch (error) {
      ctx.logger.warn(
        `auto-archive: could not record unarchive time for session "${sessionId}": ${describeError(error)}`
      );
    }
  });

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
  let timer = null;
  let active = null;
  let scanning = false;
  const lifetime = new AbortController();

  const intervalMs = () =>
    Math.max(1, Math.round(config.scanIntervalMinutes.get() * 60_000));

  const arm = (delay) => {
    if (disposed) {
      return;
    }

    if (timer !== null) {
      timer();
      timer = null;
    }

    timer = ctx.timeout(() => {
      timer = null;
      startScan();
    }, delay);
  };

  const runCycle = async () => {
    scanning = true;

    try {
      await scanSessions({
        inactivityDays: config.inactivityDays.get(),
        mergedInactivityDays: config.mergedInactivityDays.get(),
        listSessions: (signal) => ctx.sessionQuery.listSessions(signal),
        getLiveSnapshot: (sessionId) => readLiveSnapshot(ctx, sessionId),
        getCachedSnapshot: (header) => readCachedSnapshot(ctx, header),
        observeSnapshot: (sessionId, signal) =>
          observeSnapshot(ctx, sessionId, signal),
        areAllChangeRequestsMerged: (urls, signal) =>
          allChangeRequestsMerged(ctx.get("forge"), urls, { signal }),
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
      active = null;
    }
  };

  const startScan = () => {
    if (disposed || scanning) {
      return;
    }

    active = runTrackedCycle();
  };

  ctx.on("loader/volatile-update", () => {
    if (!scanning && !disposed) {
      arm(intervalMs());
    }
  });

  ctx.effect(
    () => () => {
      disposed = true;
      lifetime.abort();

      if (timer !== null) {
        timer();
        timer = null;
      }

      return active ?? undefined;
    },
    "auto-archive: scanner"
  );

  arm(0);
};
