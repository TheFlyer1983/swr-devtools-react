import type { Cache } from 'swr';
import { createCacheReader, type CacheEntry } from './cache-reader.ts';
import { checkForcedStates, restoreForcedStates } from './force-state.ts';
import { readHookCounts } from './hook-counts.ts';
import { observeCache, type CacheObserverMode } from './observe-cache.ts';

/**
 * The SWR cache as an external store: the shape React's
 * `useSyncExternalStore` expects, but with no React dependency.
 */
export interface CacheStore {
  // Properties, not methods, so they can be passed to useSyncExternalStore
  // without binding.
  /**
   * Starts observing the cache, or joins the observation already running.
   * Returns a function that leaves it. When the last subscriber leaves,
   * observing stops and any keys the panel forced are restored.
   */
  subscribe: (onChange: () => void) => () => void;
  /** The current entries. The same array until the cache changes. */
  getSnapshot: () => CacheEntry[];
  /** How the latest subscription observes the cache. */
  getMode: () => CacheObserverMode;
}

/** How often, in ms, to check for hooks that unmounted. */
const HOOK_CHECK_INTERVAL = 500;

/**
 * Creating a store only reads the cache. The patch is installed in
 * `subscribe`, which React calls after committing, so a render that React
 * discards can't leave the cache patched.
 *
 * A hook mounting writes to the cache, so the patch sees it. A hook
 * unmounting writes nothing, so hook counts are also checked on an interval.
 *
 * Subscribers share one observation, so one of them leaving doesn't restore
 * keys another still shows as forced.
 */
export function createCacheStore(cache: Cache): CacheStore {
  const reader = createCacheReader();
  let entries = reader.read(cache);
  let mode: CacheObserverMode = 'patch';
  const listeners = new Set<() => void>();
  let stop: (() => void) | undefined;

  const start = () => {
    const refresh = () => {
      entries = reader.read(cache);
      for (const listener of listeners) listener();
    };
    const observer = observeCache(cache, refresh);
    mode = observer.mode;
    // Writes made while nothing was subscribed weren't observed.
    entries = reader.read(cache);

    const timer = setInterval(() => {
      // A paused mutate(key) can end a forced state without writing.
      checkForcedStates(cache);
      if (hookCountsChanged(entries, readHookCounts(cache))) refresh();
    }, HOOK_CHECK_INTERVAL);

    return () => {
      clearInterval(timer);
      observer.unsubscribe();
      // Without the panel, nothing would be left to restore them.
      restoreForcedStates(cache);
    };
  };

  return {
    subscribe: (onChange) => {
      // Wrapped so the same function subscribed twice needs two unsubscribes.
      const listener = () => onChange();
      listeners.add(listener);
      stop ??= start();
      return () => {
        if (!listeners.delete(listener) || listeners.size > 0) return;
        stop?.();
        stop = undefined;
      };
    },
    getSnapshot: () => entries,
    getMode: () => mode
  };
}

function hookCountsChanged(
  entries: CacheEntry[],
  counts: ReadonlyMap<string, number> | undefined
): boolean {
  return entries.some((entry) => entry.hooks !== (counts && (counts.get(entry.key) ?? 0)));
}
