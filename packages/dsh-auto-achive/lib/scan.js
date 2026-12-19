/* oxlint-disable no-await-in-loop -- Sessions must be scanned sequentially so the scan can stop between them. */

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

  if (remaining <= 0) {
    return ` (${shown})`;
  }

  return ` (${shown}, … (+${remaining} more))`;
};

const readCachedMetadata = async (record, context) => {
  try {
    const raw =
      record.live === true
        ? await context.getLiveMetadata(record.header.id)
        : await context.getCachedMetadata(record.header);

    return { metadata: normalizeMetadata(raw) };
  } catch (error) {
    return context.stopped() ? { stopped: true } : { error };
  }
};

const readObservedMetadata = async (sessionId, context) => {
  try {
    const raw = await context.observeMetadata(sessionId, context.signal);

    return { metadata: normalizeMetadata(raw) };
  } catch (error) {
    return context.stopped() ? { stopped: true } : { error };
  }
};

const warnActivityFailure = (sessionId, error, context) => {
  context.logger?.warn?.(
    `auto-archive: could not read activity for session "${sessionId}": ${describeError(error)}`
  );
};

const handleReadFailure = (result, sessionId, context, state) => {
  if (result.stopped === true) {
    return true;
  }

  if (result.error === undefined) {
    return false;
  }

  state.skippedUnknown += 1;
  warnActivityFailure(sessionId, result.error, context);

  return true;
};

const needsLegacyObservation = (record, header, metadata, context) =>
  metadata === undefined &&
  record.live !== true &&
  Number.isFinite(header.createdAt) &&
  context.now() - header.createdAt >= context.inactivityDays * DAY_MS;

const resolveActivity = async (record, context, state) => {
  const { header } = record;
  const cachedResult = await readCachedMetadata(record, context);

  if (handleReadFailure(cachedResult, header.id, context, state)) {
    return null;
  }

  if (needsLegacyObservation(record, header, cachedResult.metadata, context)) {
    const observed = await readObservedMetadata(header.id, context);

    if (handleReadFailure(observed, header.id, context, state)) {
      return null;
    }

    if (observed.metadata === undefined) {
      state.skippedUnknown += 1;

      return null;
    }

    return observed.metadata.blank
      ? null
      : { metadata: observed.metadata, exactKnown: true };
  }

  if (cachedResult.metadata === undefined) {
    state.skippedUnknown += 1;

    return null;
  }

  return cachedResult.metadata.blank
    ? null
    : { metadata: cachedResult.metadata, exactKnown: false };
};

const maybePruneGrace = async (sessionId, metadata, context) => {
  const storedBefore = context.getGraceAt(sessionId);

  if (
    storedBefore !== undefined &&
    Number.isFinite(metadata.lastPromptAt) &&
    metadata.lastPromptAt >= storedBefore
  ) {
    await context.pruneGrace(sessionId, storedBefore, metadata.lastPromptAt);
  }
};

const confirmActivity = async (sessionId, activity, context, state) => {
  if (activity.exactKnown) {
    return activity.metadata;
  }

  const observed = await readObservedMetadata(sessionId, context);

  if (handleReadFailure(observed, sessionId, context, state)) {
    return null;
  }

  if (observed.metadata === undefined) {
    state.skippedUnknown += 1;

    return null;
  }

  return observed.metadata;
};

const archiveRecord = async (sessionId, context, state) => {
  try {
    // WARNING: never pass stopActivity to archiveSession; running work must not be interrupted.
    await context.archiveSession(sessionId);
    state.archivedIds.push(sessionId);
  } catch (error) {
    if (error instanceof Error && error.name === ACTIVE_SESSION_ERROR) {
      state.skippedActive += 1;

      return;
    }

    context.logger?.warn?.(
      `auto-archive: failed to archive session "${sessionId}": ${describeError(error)}`
    );
  }
};

const scanSession = async (record, context, state) => {
  const { header } = record;
  const sessionId = header.id;
  state.scanned += 1;

  if (
    context.archived.has(sessionId) ||
    context.pinned.has(sessionId) ||
    !isTargetOrigin(header.origin)
  ) {
    return;
  }

  const activity = await resolveActivity(record, context, state);

  if (activity === null) {
    return;
  }

  await maybePruneGrace(sessionId, activity.metadata, context);

  if (
    !shouldArchive({
      header,
      inactivityDays: context.inactivityDays,
      metadata: activity.metadata,
      archived: false,
      pinned: false,
      unarchivedAt: context.getGraceAt(sessionId),
      now: context.now(),
    })
  ) {
    return;
  }

  // WARNING: confirm activity from the log before archiving; a stale cached checkpoint can archive a recently used Session.
  const exact = await confirmActivity(sessionId, activity, context, state);

  if (exact === null) {
    return;
  }

  if (
    !shouldArchive({
      header,
      inactivityDays: context.inactivityDays,
      metadata: exact,
      archived: false,
      pinned: false,
      unarchivedAt: context.getGraceAt(sessionId),
      now: context.now(),
    })
  ) {
    return;
  }

  if (context.stopped()) {
    return;
  }

  // WARNING: recheck registry flags after awaits; a concurrent archive or pin may have landed.
  if (
    context.getArchivedSessionIds().includes(sessionId) ||
    context.getPinnedSessionIds().includes(sessionId)
  ) {
    return;
  }

  await archiveRecord(sessionId, context, state);
};

/**
 * Scan the live-preferred Session corpus once.
 * @param options - Service-facing callbacks, threshold, clock, cancellation, and logger.
 * @returns Counts and the Session ids archived during this scan.
 */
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

  const state = {
    scanned: 0,
    archivedIds: [],
    skippedActive: 0,
    skippedUnknown: 0,
  };

  const stopped = () => isStopped() || signal?.aborted === true;

  const context = {
    inactivityDays,
    now,
    getLiveMetadata,
    getCachedMetadata,
    observeMetadata,
    getArchivedSessionIds,
    getPinnedSessionIds,
    getGraceAt,
    pruneGrace,
    archiveSession,
    signal,
    logger,
    archived,
    pinned,
    stopped,
  };

  for (const record of records) {
    if (stopped()) {
      break;
    }

    await scanSession(record, context, state);
  }

  logger?.info?.(
    `auto-archive: scanned ${state.scanned} session(s), archived ${state.archivedIds.length}${archivedSuffix(state.archivedIds)}, ` +
      `skipped ${state.skippedActive} active, ${state.skippedUnknown} without activity data`
  );

  return state;
};
