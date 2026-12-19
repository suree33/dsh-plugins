/** Default deadline in milliseconds for reading the state of linked change requests. */
export const CHANGE_REQUEST_CHECK_TIMEOUT_MS = 60_000;

const isString = (value) =>
  Object.prototype.toString.call(value) === "[object String]";

const safeDispose = (dispose) => {
  try {
    dispose();

    return true;
  } catch {
    return false;
  }
};

const timeoutOrDefault = (timeoutMs) =>
  Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : CHANGE_REQUEST_CHECK_TIMEOUT_MS;

const resolveRefs = (forge, urls) => {
  const refs = new Map();

  for (const url of urls) {
    if (!isString(url) || url.length === 0) {
      return null;
    }

    let ref;

    try {
      ref = forge.changeRequestFromUrl(url);
    } catch {
      return null;
    }

    if (ref === undefined || ref === null) {
      return null;
    }

    let canonical;

    try {
      canonical = forge.changeRequestUrl(ref);
    } catch {
      return null;
    }

    if (!isString(canonical) || canonical.length === 0) {
      return null;
    }

    if (!refs.has(canonical)) {
      refs.set(canonical, ref);
    }
  }

  return refs;
};

const hasMergedSnapshot = (forge, ref) => {
  if (forge.latest === undefined) {
    return false;
  }

  let latest;

  try {
    latest = forge.latest(ref);
  } catch {
    return false;
  }

  return latest?.snapshot?.state === "merged";
};

const pendingRefs = (forge, refs) => {
  const pending = [];

  for (const [canonical, ref] of refs) {
    if (!hasMergedSnapshot(forge, ref)) {
      pending.push([canonical, ref]);
    }
  }

  return pending;
};

const briefListener = (canonical, state) => (update) => {
  if (state.isSettled()) {
    return;
  }

  const brief = update?.brief;

  if (brief === undefined || brief === null) {
    state.finish(false);

    return;
  }

  if (brief.state !== "merged") {
    state.finish(false);

    return;
  }

  state.remaining.delete(canonical);

  if (state.remaining.size === 0) {
    state.finish(true);
  }
};

const waitForMerged = (forge, pending, signal, waitMs) =>
  // oxlint-disable-next-line promise/avoid-new -- The forge watch API delivers status only through a callback.
  new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let abortHandler = null;
    const disposers = [];
    const remaining = new Set(pending.map(([canonical]) => canonical));

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }

      if (abortHandler !== null) {
        signal?.removeEventListener("abort", abortHandler);
      }

      for (const dispose of disposers.splice(0)) {
        safeDispose(dispose);
      }
    };

    const finish = (result) => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      resolve(result);
    };

    const state = {
      finish,
      remaining,
      isSettled: () => settled,
    };

    const addWatcher = ([canonical, ref]) => {
      if (settled) {
        return;
      }

      let dispose;

      try {
        dispose = forge.watchBrief(ref, briefListener(canonical, state));
      } catch {
        finish(false);

        return;
      }

      if (settled) {
        safeDispose(dispose);

        return;
      }

      if (dispose !== undefined && dispose !== null) {
        disposers.push(dispose);
      }
    };

    abortHandler = () => finish(false);
    signal?.addEventListener("abort", abortHandler, { once: true });
    timer = setTimeout(() => finish(false), waitMs);

    for (const entry of pending) {
      addWatcher(entry);
    }

    if (settled) {
      return;
    }

    let refreshFailed = false;

    for (const [, ref] of pending) {
      if (settled || refreshFailed) {
        break;
      }

      try {
        forge.refresh(ref);
      } catch {
        refreshFailed = true;
      }
    }

    if (refreshFailed) {
      finish(false);
    }
  });

/**
 * Read the state of every change request and report whether all are merged.
 * An unrecognized URL, a failed or slowed read, or a non-merged state resolves
 * to `false`, so callers keep their normal inactivity threshold in doubt.
 * @param forge - The `forge` service, or `undefined` when the plugin is unavailable.
 * @param urls - Visible change request URLs bound to the Session; must not be empty.
 * @param options - Cancellation and the overall wait deadline.
 * @returns `true` only when every change request is known to be merged.
 */
export const allChangeRequestsMerged = async (forge, urls, options = {}) => {
  const { signal, timeoutMs = CHANGE_REQUEST_CHECK_TIMEOUT_MS } = options;

  if (forge === undefined || forge === null) {
    return false;
  }

  if (!Array.isArray(urls) || urls.length === 0 || signal?.aborted === true) {
    return false;
  }

  const refs = resolveRefs(forge, urls);

  if (refs === null) {
    return false;
  }

  const pending = pendingRefs(forge, refs);

  if (pending.length === 0) {
    return true;
  }

  if (signal?.aborted === true) {
    return false;
  }

  return await waitForMerged(
    forge,
    pending,
    signal,
    timeoutOrDefault(timeoutMs)
  );
};
