import type { Cache, ScopedMutator } from 'swr';
import { forceState, restoreForcedStates, restoreState, type ForcedState } from './force-state.ts';

/** What the panel can do to a key. Keys are raw cache keys from the reader. */
export interface CacheActions {
  /** Refetches the key through its mounted hook. No-op without one. */
  revalidate: (key: string) => Promise<void>;
  /**
   * Removes the key. Mounted hooks re-render with no data, except hooks using
   * `keepPreviousData`, which keep showing their last data until they next
   * fetch: SWR keeps that copy inside the hook and has no per-key way to drop
   * it.
   */
  remove: (key: string) => Promise<void>;
  /**
   * Removes every key, including infinite and subscription keys, without
   * refetching. When given SWR's `unload` (SWR 2.5+, from `useSWRConfig()`),
   * it also drops data kept by `keepPreviousData`. Without it, it removes
   * keys one by one, with the same limit as `remove`.
   */
  clearAll: () => Promise<void>;
  /** Replaces the key's data without refetching. */
  setData: (key: string, data: unknown) => Promise<void>;
  /**
   * Puts the key into a loading or error state until restored. Returns false
   * when it can't (see `forceState`).
   */
  force: (key: string, state: ForcedState) => boolean;
  /** Puts a forced key back. No-op for a key that isn't forced. */
  restore: (key: string) => void;
}

/** The parts of `useSWRConfig()` the actions use. */
export interface CacheActionsConfig {
  cache: Cache;
  mutate: ScopedMutator;
  /**
   * SWR's cache-bound `unload`, added in SWR 2.5. Typed here rather than
   * imported, because older versions don't export the `Unloader` type.
   */
  unload?: (options?: { revalidate?: boolean }) => void;
}

/**
 * Creates the panel's actions for one SWR cache. Pass `useSWRConfig()`.
 *
 * Raw cache keys work with `mutate` because SWR serialises a string key to
 * itself, so `@"/api/posts",1,` targets the same entry.
 *
 * Remove, Clear all and Set data restore forced keys first. Otherwise Set data
 * leaves `isLoading` stuck, and removing leaves the parked request behind, so
 * a hook that mounts later waits on it forever.
 */
export function createCacheActions({ cache, mutate, unload }: CacheActionsConfig): CacheActions {
  const remove = async (key: string) => {
    restoreState(cache, key);
    if (cache.get(key) === undefined) return;
    // cache.delete alone doesn't notify mounted hooks (see the
    // cache-observation spike), so clear the data through mutate first.
    await mutate(key, undefined, { revalidate: false });
    cache.delete(key);
  };

  return {
    async revalidate(key) {
      // One argument only: SWR treats `mutate(key)` as "refetch". It also
      // ends a forced state, which the panel then cleans up.
      await mutate(key);
    },
    remove,
    async clearAll() {
      restoreForcedStates(cache);
      if (typeof unload === 'function') {
        // SWR's own way to empty the cache: it also cancels in-flight
        // requests and drops data kept by keepPreviousData.
        unload({ revalidate: false });
        return;
      }
      // Older SWR: remove keys one by one, since the filter form of mutate
      // skips infinite and subscription keys.
      await Promise.all([...cache.keys()].map(remove));
    },
    async setData(key, data) {
      restoreState(cache, key);
      await mutate(key, data, { revalidate: false });
    },
    force(key, state) {
      return forceState(cache, key, state) !== undefined;
    },
    restore(key) {
      restoreState(cache, key);
    }
  };
}
