/* oxlint-disable no-await-in-loop -- Sessions must be scanned sequentially so the scan can stop between them. */

import {
  DAY_MS,
  isTargetOrigin,
  normalizeMetadata,
  shouldArchive,
  visibleChangeRequestUrls,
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

const isRecord = (value) =>
  Object.prototype.toString.call(value) === "[object Object]";

const normalizeSnapshot = (raw) => {
  const snapshot = isRecord(raw) ? raw : {};

  return {
    metadata: normalizeMetadata(snapshot.metadata),
    changeRequests: visibleChangeRequestUrls(snapshot.changeRequests),
  };
};

const readCachedSnapshot = async (record, context) => {
  try {
    const raw =
      record.live === true
        ? await context.getLiveSnapshot(record.header.id)
        : await context.getCachedSnapshot(record.header);

    return { snapshot: normalizeSnapshot(raw) };
  } catch (error) {
    return context.stopped() ? { stopped: true } : { error };
  }
};

const readObservedSnapshot = async (sessionId, context) => {
  try {
    const raw = await context.observeSnapshot(sessionId, context.signal);

    return { snapshot: normalizeSnapshot(raw) };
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

const needsLegacyObservation = (record, header, snapshot, context) =>
  snapshot.metadata === undefined &&
  record.live !== true &&
  Number.isFinite(header.createdAt) &&
  context.now() - header.createdAt >= context.reachableDays * DAY_MS;

const resolveSnapshot = async (record, context, state) => {
  const { header } = record;
  const cachedResult = await readCachedSnapshot(record, context);

  if (handleReadFailure(cachedResult, header.id, context, state)) {
    return null;
  }

  if (needsLegacyObservation(record, header, cachedResult.snapshot, context)) {
    const observed = await readObservedSnapshot(header.id, context);

    if (handleReadFailure(observed, header.id, context, state)) {
      return null;
    }

    if (observed.snapshot.metadata === undefined) {
      state.skippedUnknown += 1;

      return null;
    }

    return observed.snapshot.metadata.blank
      ? null
      : { exactKnown: true, snapshot: observed.snapshot };
  }

  if (cachedResult.snapshot.metadata === undefined) {
    state.skippedUnknown += 1;

    return null;
  }

  return cachedResult.snapshot.metadata.blank
    ? null
    : { exactKnown: false, snapshot: cachedResult.snapshot };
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

const confirmSnapshot = async (sessionId, activity, context, state) => {
  if (activity.exactKnown) {
    return activity.snapshot;
  }

  const observed = await readObservedSnapshot(sessionId, context);

  if (handleReadFailure(observed, sessionId, context, state)) {
    return null;
  }

  if (observed.snapshot.metadata === undefined) {
    state.skippedUnknown += 1;

    return null;
  }

  return observed.snapshot;
};

const isArchiveCandidate = (sessionId, header, snapshot, context) => {
  const graceAt = context.getGraceAt(sessionId);
  const now = context.now();

  const normalEligible = shouldArchive({
    header,
    now,
    archived: false,
    inactivityDays: context.inactivityDays,
    metadata: snapshot.metadata,
    pinned: false,
    unarchivedAt: graceAt,
  });

  if (normalEligible) {
    return true;
  }

  if (context.mergedInactivityDays === null) {
    return false;
  }

  if (
    snapshot.changeRequests !== undefined &&
    snapshot.changeRequests.length === 0
  ) {
    return false;
  }

  return shouldArchive({
    header,
    now,
    archived: false,
    inactivityDays: context.mergedInactivityDays,
    metadata: snapshot.metadata,
    pinned: false,
    unarchivedAt: graceAt,
  });
};

const checkAllChangeRequestsMerged = async (sessionId, snapshot, context) => {
  const urls = snapshot.changeRequests;

  if (urls === undefined || urls.length === 0) {
    return false;
  }

  try {
    return (
      (await context.areAllChangeRequestsMerged(urls, context.signal)) === true
    );
  } catch (error) {
    if (!context.stopped()) {
      context.logger?.warn?.(
        `auto-archive: could not check change requests for session "${sessionId}": ${describeError(error)}`
      );
    }

    return false;
  }
};

const isArchiveDecision = async (sessionId, header, snapshot, context) => {
  const graceAt = context.getGraceAt(sessionId);
  const now = context.now();

  if (
    shouldArchive({
      header,
      now,
      archived: false,
      inactivityDays: context.inactivityDays,
      metadata: snapshot.metadata,
      pinned: false,
      unarchivedAt: graceAt,
    })
  ) {
    return true;
  }

  if (context.mergedInactivityDays === null) {
    return false;
  }

  const oldEnoughForMerged = shouldArchive({
    header,
    now,
    archived: false,
    inactivityDays: context.mergedInactivityDays,
    metadata: snapshot.metadata,
    pinned: false,
    unarchivedAt: graceAt,
  });

  if (!oldEnoughForMerged) {
    return false;
  }

  return await checkAllChangeRequestsMerged(sessionId, snapshot, context);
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

  const activity = await resolveSnapshot(record, context, state);

  if (activity === null) {
    return;
  }

  await maybePruneGrace(sessionId, activity.snapshot.metadata, context);

  if (!isArchiveCandidate(sessionId, header, activity.snapshot, context)) {
    return;
  }

  // WARNING: confirm exact activity and change request bindings from the log before archiving; stale checkpoints can archive a recently used Session or one with an open change request.
  const exact = await confirmSnapshot(sessionId, activity, context, state);

  if (exact === null) {
    return;
  }

  if (!(await isArchiveDecision(sessionId, header, exact, context))) {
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
 * @param options - Service-facing callbacks, thresholds, clock, cancellation, and logger.
 * @returns Counts and the Session ids archived during this scan.
 */
export const scanSessions = async ({
  inactivityDays,
  mergedInactivityDays,
  now = Date.now,
  listSessions,
  getLiveSnapshot,
  getCachedSnapshot,
  observeSnapshot,
  areAllChangeRequestsMerged,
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

  const normalizedMergedDays =
    Number.isFinite(mergedInactivityDays) && mergedInactivityDays > 0
      ? mergedInactivityDays
      : null;

  const reachableDays =
    normalizedMergedDays !== null && normalizedMergedDays < inactivityDays
      ? normalizedMergedDays
      : inactivityDays;

  const state = {
    scanned: 0,
    archivedIds: [],
    skippedActive: 0,
    skippedUnknown: 0,
  };

  const stopped = () => isStopped() || signal?.aborted === true;

  const context = {
    inactivityDays,
    reachableDays,
    now,
    getLiveSnapshot,
    getCachedSnapshot,
    observeSnapshot,
    areAllChangeRequestsMerged,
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
    mergedInactivityDays: normalizedMergedDays,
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
