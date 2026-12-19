/** Milliseconds in one day. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Default number of full days without human input before archiving. */
export const DEFAULT_INACTIVITY_DAYS = 3;

/** Default number of full days without human input before archiving when all linked change requests are merged. */
export const DEFAULT_MERGED_INACTIVITY_DAYS = 1;

/** Default minutes between scans. */
export const DEFAULT_SCAN_INTERVAL_MINUTES = 60;

/** Smallest configurable inactivity period, in days. */
export const MIN_INACTIVITY_DAYS = 1;

/** Largest configurable inactivity period, in days. */
export const MAX_INACTIVITY_DAYS = 365;

/** Smallest configurable merged inactivity period, in days. */
export const MIN_MERGED_INACTIVITY_DAYS = 1;

/** Largest configurable merged inactivity period, in days. */
export const MAX_MERGED_INACTIVITY_DAYS = 365;

/** Smallest configurable scan interval, in minutes. */
export const MIN_SCAN_INTERVAL_MINUTES = 5;

/** Largest configurable scan interval, in minutes. */
export const MAX_SCAN_INTERVAL_MINUTES = 1440;

const isRecord = (value) =>
  Object.prototype.toString.call(value) === "[object Object]";

const isString = (value) =>
  Object.prototype.toString.call(value) === "[object String]";

/**
 * Validate and normalize the `sessionListMetadata` projection value.
 * @param metadata - Projection value from `getListMetadata` or the projection cache.
 * @returns The usable `{ blank, lastPromptAt }` value, or `undefined` when the value cannot be trusted.
 */
export const normalizeMetadata = (metadata) => {
  const record = isRecord(metadata) ? metadata : {};
  const { blank, lastPromptAt } = record;
  const validBlank = blank === true || blank === false;

  const validPrompt = lastPromptAt === null || Number.isFinite(lastPromptAt);

  return validBlank && validPrompt ? { blank, lastPromptAt } : undefined;
};

const isValidDays = (days) => Number.isFinite(days) && days > 0;

const isValidChangeRequestBinding = (binding) => {
  if (!isRecord(binding)) {
    return false;
  }

  const validUrl = isString(binding.url) && binding.url.length > 0;

  const validDismissed =
    binding.dismissed === true || binding.dismissed === false;

  return validUrl && validDismissed;
};

/**
 * Read the URLs of the change requests visibly bound to a Session.
 * @param bindings - The `forgeChangeRequests` projection value, or `undefined` when it could not be read.
 * @returns The non-dismissed URLs in binding order, or `undefined` when the value is not a valid binding list.
 */
export const visibleChangeRequestUrls = (bindings) => {
  const urls = [];
  let valid = Array.isArray(bindings);

  if (valid) {
    for (const binding of bindings) {
      if (!isValidChangeRequestBinding(binding)) {
        valid = false;
        break;
      }

      if (!binding.dismissed) {
        urls.push(binding.url);
      }
    }
  }

  return valid ? urls : undefined;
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
    Number.isFinite(createdAt) ? createdAt : 0,
    Number.isFinite(promptAt) ? promptAt : 0,
    Number.isFinite(unarchivedAt) ? unarchivedAt : 0
  );
};

/**
 * Decide whether one Session should be auto-archived now.
 * @param options - Header, activity metadata, registry flags, grace timestamp, clock, and thresholds.
 *   When every linked change request is merged, the earlier of the normal and merged thresholds applies.
 * @returns `true` only when the Session is an unarchived, unpinned, non-blank ordinary Session
 *   whose last activity is at least the configured (or merged) number of days ago.
 */
export const shouldArchive = ({
  header,
  metadata,
  archived,
  pinned,
  unarchivedAt,
  now,
  inactivityDays,
  mergedInactivityDays,
  allChangeRequestsMerged,
}) => {
  if (archived === true || pinned === true) {
    return false;
  }

  if (!isRecord(header)) {
    return false;
  }

  if (!isTargetOrigin(header.origin)) {
    return false;
  }

  const activity = normalizeMetadata(metadata);

  if (activity === undefined || activity.blank) {
    return false;
  }

  if (!Number.isFinite(now)) {
    return false;
  }

  if (!isValidDays(inactivityDays)) {
    return false;
  }

  const mergedApplies =
    allChangeRequestsMerged === true && isValidDays(mergedInactivityDays);

  const thresholdDays = mergedApplies
    ? Math.min(inactivityDays, mergedInactivityDays)
    : inactivityDays;

  return (
    now - lastActivityAt(header.createdAt, activity, unarchivedAt) >=
    thresholdDays * DAY_MS
  );
};
