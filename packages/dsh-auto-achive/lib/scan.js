/**
 * One scan of the Session corpus. Kept free of DeepSeek Harness imports and
 * service lookups so the decision loop and its failure handling can be tested
 * with Node's built-in test runner. The Host plugin supplies the real service
 * calls and storage operations.
 */

// The scan processes Sessions sequentially so it can stop between them and
// confirm activity before archiving.
/* oxlint-disable no-await-in-loop */

import {
  DAY_MS,
  isTargetOrigin,
  normalizeMetadata,
  shouldArchive,
} from "./auto-archive.js";

const ACTIVE_SESSION_ERROR = "WorkspaceActiveSessionError";
const MAX_LOGGED_ARCHIVED_IDS = 20;

const describeError = (error) =>
  error instanceof Error ? error.message : String(error);

const archivedSuffix = (archivedIds) => {
  if (archivedIds.length === 0) {
    return "";
  }
  const shown = archivedIds.slice(0, MAX_LOGGED_ARCHIVED_IDS).join(", ");
  const remaining = archivedIds.length - MAX_LOGGED_ARCHIVED_IDS;
  return ` (${shown}${remaining > 0 ? `, … (+${remaining} more)` : ""})`;
};

/**
 * Scan the live-preferred Session corpus once.
 * @param options - Service-facing callbacks, threshold, clock, cancellation, and logger.
 * @returns Counts and the Session ids archived during this scan.
 */
// The scan keeps every skip and retry rule visible in one sequential loop.
// oxlint-disable-next-line complexity
export const scanSessions = async ({
  inactivityDays,
  now = Date.now,
  listSessions,
  getLiveMetadata,
  getCachedMetadata,
  observeMetadata,
  getArchivedSessionIds,
  getPinnedSessionIds,
  getGraceAt,
  pruneGrace,
  archiveSession,
  isStopped = () => false,
  signal,
  logger,
}) => {
  const records = await listSessions(signal);
  const archived = new Set(getArchivedSessionIds());
  const pinned = new Set(getPinnedSessionIds());
  const archivedIds = [];
  let scanned = 0;
  let skippedActive = 0;
  let skippedUnknown = 0;

  const stopped = () => isStopped() || signal?.aborted === true;

  for (const record of records) {
    if (stopped()) {
      break;
    }
    const { header } = record;
    const sessionId = header.id;
    scanned += 1;

    if (archived.has(sessionId) || pinned.has(sessionId)) {
      continue;
    }
    if (!isTargetOrigin(header.origin)) {
      continue;
    }

    // A live Session answers from memory; a cold one uses the cached list
    // metadata first so the scan stays cheap for the many old Sessions.
    let cached;
    let exactKnown = false;
    try {
      cached =
        record.live === true
          ? normalizeMetadata(await getLiveMetadata(sessionId))
          : normalizeMetadata(await getCachedMetadata(header));
    } catch (error) {
      if (stopped()) {
        break;
      }
      skippedUnknown += 1;
      logger?.warn?.(
        `auto-archive: could not read activity for session "${sessionId}": ${describeError(error)}`
      );
      continue;
    }

    if (
      cached === undefined &&
      record.live !== true &&
      Number.isFinite(header.createdAt) &&
      now() - header.createdAt >= inactivityDays * DAY_MS
    ) {
      // Legacy Sessions may lack a usable list-metadata checkpoint. Read the
      // log once through the query service without attaching an Agent.
      try {
        cached = normalizeMetadata(await observeMetadata(sessionId, signal));
        exactKnown = cached !== undefined;
      } catch (error) {
        if (stopped()) {
          break;
        }
        skippedUnknown += 1;
        logger?.warn?.(
          `auto-archive: could not read activity for session "${sessionId}": ${describeError(error)}`
        );
        continue;
      }
    }
    if (cached === undefined) {
      skippedUnknown += 1;
      continue;
    }
    if (cached.blank) {
      continue;
    }

    const storedBefore = getGraceAt(sessionId);
    if (
      storedBefore !== undefined &&
      typeof cached.lastPromptAt === "number" &&
      cached.lastPromptAt >= storedBefore
    ) {
      await pruneGrace(sessionId, storedBefore, cached.lastPromptAt);
    }

    if (
      !shouldArchive({
        header,
        metadata: cached,
        archived: false,
        pinned: false,
        unarchivedAt: getGraceAt(sessionId),
        now: now(),
        inactivityDays,
      })
    ) {
      continue;
    }

    // Candidate passed the cheap check. Confirm from the actual log (or live
    // Session) before writing so a stale projection checkpoint cannot cause an
    // archive of a recently used Session. A metadata value that was already
    // read from the log needs no second read.
    let exact;
    if (exactKnown) {
      exact = cached;
    } else {
      try {
        exact = normalizeMetadata(await observeMetadata(sessionId, signal));
      } catch (error) {
        if (stopped()) {
          break;
        }
        skippedUnknown += 1;
        logger?.warn?.(
          `auto-archive: could not read activity for session "${sessionId}": ${describeError(error)}`
        );
        continue;
      }
    }
    if (exact === undefined) {
      skippedUnknown += 1;
      continue;
    }
    if (
      !shouldArchive({
        header,
        metadata: exact,
        archived: false,
        pinned: false,
        unarchivedAt: getGraceAt(sessionId),
        now: now(),
        inactivityDays,
      })
    ) {
      continue;
    }

    if (stopped()) {
      break;
    }
    // Completed registry operations are visible here. An operation queued but
    // not yet applied cannot be observed through the getters; the registry's
    // own write order then decides whether this archive or that action lands
    // later on the same Session.
    if (getArchivedSessionIds().includes(sessionId)) {
      continue;
    }
    if (getPinnedSessionIds().includes(sessionId)) {
      continue;
    }

    try {
      // Never pass stopActivity: running work (a turn, job, subagent, or
      // active schedule) makes the registry refuse and this Session is retried
      // on a later scan without being disturbed.
      await archiveSession(sessionId);
      archivedIds.push(sessionId);
    } catch (error) {
      if (error instanceof Error && error.name === ACTIVE_SESSION_ERROR) {
        skippedActive += 1;
      } else {
        logger?.warn?.(
          `auto-archive: failed to archive session "${sessionId}": ${describeError(error)}`
        );
      }
    }
  }

  logger?.info?.(
    `auto-archive: scanned ${scanned} session(s), archived ${archivedIds.length}${archivedSuffix(archivedIds)}, ` +
      `skipped ${skippedActive} active, ${skippedUnknown} without activity data`
  );
  return { scanned, archivedIds, skippedActive, skippedUnknown };
};
