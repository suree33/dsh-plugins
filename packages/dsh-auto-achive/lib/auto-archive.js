/**
 * Pure decision rules for deciding which Sessions the auto-archive scanner
 * may archive. Kept free of DeepSeek Harness imports so the rules can be
 * tested with Node's built-in test runner.
 */

/** Milliseconds in one day. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Default number of full days without human input before archiving. */
export const DEFAULT_INACTIVITY_DAYS = 3;

/** Default minutes between scans. */
export const DEFAULT_SCAN_INTERVAL_MINUTES = 60;

/** Smallest configurable inactivity period, in days. */
export const MIN_INACTIVITY_DAYS = 1;

/** Largest configurable inactivity period, in days. */
export const MAX_INACTIVITY_DAYS = 365;

/** Smallest configurable scan interval, in minutes. */
export const MIN_SCAN_INTERVAL_MINUTES = 5;

/** Largest configurable scan interval, in minutes. */
export const MAX_SCAN_INTERVAL_MINUTES = 1440;

/**
 * Validate and normalize the `sessionListMetadata` projection value.
 * @param metadata - Projection value from `getListMetadata` or the projection cache.
 * @returns The usable `{ blank, lastPromptAt }` value, or `undefined` when the value cannot be trusted.
 */
export const normalizeMetadata = (metadata) => {
  if (metadata === null || typeof metadata !== "object") {
    return;
  }
  const { blank, lastPromptAt } = metadata;
  if (blank !== true && blank !== false) {
    return;
  }
  if (
    lastPromptAt !== null &&
    (typeof lastPromptAt !== "number" || !Number.isFinite(lastPromptAt))
  ) {
    return;
  }
  return { blank, lastPromptAt };
};

/**
 * Whether a Session origin belongs to the ordinary sidebar-visible population.
 * Subagent children and side conversations stay out of the auto-archive target set.
 * @param origin - Session header origin, if any.
 * @returns `true` for an ordinary Session (including forks and rewind children).
 */
export const isTargetOrigin = (origin) =>
  origin !== "subagent" && origin !== "side";

/**
 * Compute the effective last-activity epoch.
 * @param createdAt - Session creation epoch in milliseconds.
 * @param metadata - Normalized session-list metadata.
 * @param unarchivedAt - Last manual unarchive epoch recorded by this plugin, if any.
 * @returns The newest of creation, the latest human prompt, and the last manual unarchive.
 */
export const lastActivityAt = (createdAt, metadata, unarchivedAt) => {
  const promptAt = metadata?.lastPromptAt;
  return Math.max(
    typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : 0,
    typeof promptAt === "number" && Number.isFinite(promptAt) ? promptAt : 0,
    typeof unarchivedAt === "number" && Number.isFinite(unarchivedAt)
      ? unarchivedAt
      : 0
  );
};

/**
 * Decide whether one Session should be auto-archived now.
 * @param options - Header, activity metadata, registry flags, grace timestamp, clock, and threshold.
 * @returns `true` only when the Session is an unarchived, unpinned, non-blank ordinary Session
 *   whose last activity is at least the configured number of days ago.
 */
export const shouldArchive = ({
  header,
  metadata,
  archived,
  pinned,
  unarchivedAt,
  now,
  inactivityDays,
}) => {
  if (archived === true || pinned === true) {
    return false;
  }
  if (header === null || typeof header !== "object") {
    return false;
  }
  if (!isTargetOrigin(header.origin)) {
    return false;
  }
  const activity = normalizeMetadata(metadata);
  if (activity === undefined || activity.blank) {
    return false;
  }
  if (typeof now !== "number" || !Number.isFinite(now)) {
    return false;
  }
  if (
    typeof inactivityDays !== "number" ||
    !Number.isFinite(inactivityDays) ||
    inactivityDays <= 0
  ) {
    return false;
  }
  return (
    now - lastActivityAt(header.createdAt, activity, unarchivedAt) >=
    inactivityDays * DAY_MS
  );
};
