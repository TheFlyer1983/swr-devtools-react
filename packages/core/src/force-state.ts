import type { Cache, State } from 'swr';
import { createCacheHelper, getTimestamp, SWRGlobalState } from 'swr/_internal';
import { isPlainRecord } from './hook-counts.ts';
import { observeCache, setWriteGuard, type CacheObserver } from './observe-cache.ts';

/** A state the panel can put a key into. */
export type ForcedState = 'loading' | 'error';

/** The fields a forced state sets, and restore writes back. */
type Fields = Pick<State, 'data' | 'error' | 'isLoading' | 'isValidating'>;

const FIELDS = ['data', 'error', 'isLoading', 'isValidating'] as const;

interface Forced {
  key: string;
  state: ForcedState;
  /** The request parked in SWR's request table to hold the state. */
  parked: readonly [Promise<undefined>, number];
  settle: () => void;
  /** What the entry would be without the panel. */
  shadow: Fields;
  /**
   * The flags the latest write wanted, if the guard overrode them. A request
   * that starts before replacing the parked one (e.g. an `onErrorRetry` with
   * `dedupe: false`) writes its flags while the guard is still on.
   */
  overriddenFlags: Pick<Fields, 'isLoading' | 'isValidating'> | undefined;
  values: Fields;
  /** Set during the panel's own switching write, which the guard lets through. */
  switching: boolean;
  /** Set when the key is deleted: cleanup then writes nothing back. */
  gone: boolean;
  /** Keeps the cache patched, so the guard holds, and checks after writes. */
  observer: CacheObserver;
}

const forcedKeys = new WeakMap<Cache, Map<string, Forced>>();

/**
 * SWR's request table, `FETCH`, the third item of its state for the cache.
 * It maps a key to its in-flight request and that request's timestamp.
 * Undocumented, so anything that doesn't look like it gives `undefined`.
 */
function readRequests(cache: Cache): Record<string, unknown> | undefined {
  const state: unknown = SWRGlobalState.get(cache);
  if (!Array.isArray(state)) return undefined;
  // The fifth item is the setter `createCacheHelper` writes through.
  if (typeof state[5] !== 'function') return undefined;
  const requests: unknown = state[2];
  return isPlainRecord(requests) ? requests : undefined;
}

/**
 * Whether SWR's state for the cache has the shape forcing relies on. The
 * panel also needs to have patched the cache: `forceState` returns
 * `undefined` when observing has fallen back to polling.
 */
export function canForceState(cache: Cache): boolean {
  return readRequests(cache) !== undefined;
}

/** The state `key` is forced into, if any. */
export function getForcedState(cache: Cache, key: string): ForcedState | undefined {
  return forcedKeys.get(cache)?.get(key)?.state;
}

/**
 * Puts `key` into a loading or error state, so the app's own loading or error
 * UI renders, and returns a function that puts it back. Returns `undefined`
 * when it can't: SWR's state isn't the expected shape, the cache can't be
 * patched, or the key is validating.
 *
 * Calling it again for a forced key returns the same restore. Forcing the
 * other state switches in place, keeping the same restore, so it can't be
 * refused. See docs/spikes/trigger-states.md for how the state is held and
 * restored.
 */
export function forceState(
  cache: Cache,
  key: string,
  state: ForcedState
): (() => void) | undefined {
  const requests = readRequests(cache);
  if (!requests) return undefined;

  // Ends a forced state something else ended but the checks haven't caught.
  checkForcedStates(cache);
  let forced = forcedKeys.get(cache);
  const existing = forced?.get(key);
  if (existing) {
    if (existing.state !== state) switchState(cache, existing, state);
    return () => finishIfCurrent(cache, existing);
  }

  const current = cache.get(key);
  // A snapshot taken mid-request would describe a request that no longer
  // counts once the key is forced.
  if (current?.isValidating) return undefined;

  const observer = observeCache(cache, () => checkForcedStates(cache));
  if (observer.mode !== 'patch') {
    observer.unsubscribe();
    return undefined;
  }

  // Revalidations dedupe on the key's request, so a promise that doesn't
  // settle until restore holds off focus, reconnect, polling and mounts.
  let resolve: ((value: undefined) => void) | undefined;
  const promise = new Promise<undefined>((onSettle) => {
    resolve = onSettle;
  });
  const record: Forced = {
    key,
    state,
    parked: [promise, getTimestamp()],
    settle: () => resolve?.(undefined),
    shadow: pick(current),
    overriddenFlags: undefined,
    values: forcedValues(state),
    switching: false,
    gone: false,
    observer
  };

  if (!forced) {
    forced = new Map();
    forcedKeys.set(cache, forced);
  }
  forced.set(key, record);
  requests[key] = record.parked;
  createCacheHelper(cache, key)[1](record.values);

  // Installed after the forcing write, so that write doesn't reach the shadow.
  setWriteGuard(cache, key, {
    set(value) {
      if (record.gone || record.switching) return value;
      // SWR's setter hands over the update merged into the stored (forced)
      // entry, so the fields that differ are the ones the write changed. A
      // field set to its forced value is missed: an accepted limit.
      const stored = cache.get(key);
      for (const field of FIELDS) {
        if (!Object.is(value[field], stored?.[field])) record.shadow[field] = value[field];
      }
      // Once SWR removes or replaces the parked request, its writes go
      // through untouched, and the next check ends the forced state.
      if (requests[key] !== record.parked) {
        record.overriddenFlags = undefined;
        return value;
      }
      record.overriddenFlags = { isLoading: value.isLoading, isValidating: value.isValidating };
      return { ...value, ...record.values };
    },
    delete() {
      record.gone = true;
    }
  });

  return () => finishIfCurrent(cache, record);
}

/** Writes the other forced state, keeping the parked request and the shadow. */
function switchState(cache: Cache, record: Forced, state: ForcedState): void {
  record.state = state;
  record.values = forcedValues(state);
  record.switching = true;
  try {
    createCacheHelper(cache, record.key)[1](record.values);
  } finally {
    record.switching = false;
  }
}

/** Restores `key` if it's forced. */
export function restoreState(cache: Cache, key: string): void {
  const record = forcedKeys.get(cache)?.get(key);
  if (record) finish(cache, record);
}

/** Restores every forced key in the cache. */
export function restoreForcedStates(cache: Cache): void {
  for (const record of forcedKeys.get(cache)?.values() ?? []) finish(cache, record);
}

/**
 * Cleans up keys whose forced state something else ended: Revalidate, the
 * app's `mutate`, `unload()` or the key being deleted. Runs after writes to
 * the cache, and should also run on an interval, because a `mutate(key)`
 * while SWR is paused removes the parked request without writing.
 */
export function checkForcedStates(cache: Cache): void {
  const forced = forcedKeys.get(cache);
  if (!forced || forced.size === 0) return;
  const requests = readRequests(cache);
  for (const record of forced.values()) {
    if (record.gone || requests?.[record.key] !== record.parked) finish(cache, record);
  }
}

function finishIfCurrent(cache: Cache, record: Forced): void {
  if (forcedKeys.get(cache)?.get(record.key) === record) finish(cache, record);
}

/**
 * Ends a forced state, by restore or because something else ended it, and
 * writes back what SWR would be showing without the panel.
 */
function finish(cache: Cache, record: Forced): void {
  const { key } = record;
  forcedKeys.get(cache)?.delete(key);
  setWriteGuard(cache, key, undefined);

  const requests = readRequests(cache);
  if (requests?.[key] === record.parked) delete requests[key];
  // Waiting revalidations, including a refreshInterval poll, see the request
  // is gone and discard the result. Unsettled, they'd wait forever.
  record.settle();

  try {
    if (record.gone || cache.get(key) === undefined) return;
    // `<SWRConfig>` drops its state for the cache when it unmounts, before
    // the panel restores. No hook is left to notify, but the cache may be
    // reused, so the shadow is still written.
    const set = requests
      ? createCacheHelper(cache, key)[1]
      : (info: Fields) => cache.set(key, { ...cache.get(key), ...info });
    const { shadow } = record;
    if (requests?.[key] !== undefined) {
      // A newer request owns the flags, and its own final write sets the rest.
      // If the guard overrode the flags it started with, put those back. The
      // shadow can't be used: under forced loading, a start write's flags
      // equal the forced ones, so the shadow never saw them.
      set({ data: shadow.data, error: shadow.error, ...record.overriddenFlags });
    } else {
      // Every field explicitly: the setter merges, so one left out would keep
      // its forced value.
      set({
        data: shadow.data,
        error: shadow.error,
        isLoading: shadow.isLoading,
        isValidating: shadow.isValidating
      });
    }
  } finally {
    record.observer.unsubscribe();
  }
}

function pick(state: State | undefined): Fields {
  return {
    data: state?.data,
    error: state?.error,
    isLoading: state?.isLoading,
    isValidating: state?.isValidating
  };
}

/**
 * Forced error clears `data` too: a Suspense hook only throws to its error
 * boundary without data, and apps that check `data` first would never show
 * their error UI.
 */
function forcedValues(state: ForcedState): Fields {
  return state === 'loading'
    ? { data: undefined, error: undefined, isLoading: true, isValidating: true }
    : {
        data: undefined,
        error: new Error('Error triggered from SWR Devtools'),
        isLoading: false,
        isValidating: false
      };
}
