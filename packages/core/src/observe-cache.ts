import type { Cache, State } from 'swr';

/**
 * How changes are detected:
 * - `patch`: `set`/`delete` on the cache are wrapped, so every write is seen.
 * - `poll`: the cache couldn't be patched (e.g. it's frozen), so it's compared
 *   on an interval. Short-lived states between polls can be missed.
 */
export type CacheObserverMode = 'patch' | 'poll';

export interface CacheObserver {
  mode: CacheObserverMode;
  /** Stops notifying. Safe to call more than once. */
  unsubscribe: () => void;
}

export interface ObserveCacheOptions {
  /** Poll interval in ms, used only when the cache can't be patched. */
  pollInterval?: number;
}

const DEFAULT_POLL_INTERVAL = 250;

/**
 * Sees every write to one key before it reaches the cache. Used to hold a
 * forced state (see force-state.ts).
 */
export interface WriteGuard {
  /** Returns the state to store instead of `value`. */
  set(value: State): State;
  /** Called after the key is deleted. */
  delete(): void;
}

/** One patch per cache object, shared by every listener on it. */
interface Patch {
  listeners: Set<() => void>;
  guards: Map<string, WriteGuard>;
  scheduled: boolean;
  restore(): void;
}

const patches = new WeakMap<Cache, Patch>();

/**
 * Sets or removes the guard for `key`. Returns false when the cache isn't
 * patched, so there's nothing to hold the guard. Callers keep an observer
 * subscribed while their guard is set, so the patch stays installed.
 */
export function setWriteGuard(cache: Cache, key: string, guard: WriteGuard | undefined): boolean {
  const patch = patches.get(cache);
  if (!patch) return false;
  if (guard) patch.guards.set(key, guard);
  else patch.guards.delete(key);
  return true;
}

/**
 * Calls `listener` after the SWR cache changes: a key added, changed or
 * removed. Notifications are batched, so many writes in one task produce one
 * call.
 *
 * Wraps `set` and `delete` on the cache object SWR already uses, which needs
 * no setup from the app (see docs/spikes/cache-observation.md). Falls back to
 * polling when the cache can't be patched.
 */
export function observeCache(
  cache: Cache,
  listener: () => void,
  options: ObserveCacheOptions = {}
): CacheObserver {
  const patch = patches.get(cache) ?? installPatch(cache);
  if (!patch) return pollCache(cache, listener, options.pollInterval ?? DEFAULT_POLL_INTERVAL);

  // Wrap the listener so each subscription is distinct, even if the same
  // function is passed twice, and can be removed exactly once.
  const subscription = () => listener();
  patch.listeners.add(subscription);

  let active = true;
  return {
    mode: 'patch',
    unsubscribe() {
      if (!active) return;
      active = false;
      patch.listeners.delete(subscription);
      if (patch.listeners.size === 0) {
        patch.restore();
        patches.delete(cache);
      }
    }
  };
}

function installPatch(cache: Cache): Patch | undefined {
  const ownSet = Object.getOwnPropertyDescriptor(cache, 'set');
  const ownDelete = Object.getOwnPropertyDescriptor(cache, 'delete');
  const originalSet = cache.set.bind(cache);
  const originalDelete = cache.delete.bind(cache);

  const patch: Patch = {
    listeners: new Set(),
    guards: new Map(),
    scheduled: false,
    restore() {
      restoreMethod(cache, 'set', ownSet);
      restoreMethod(cache, 'delete', ownDelete);
    }
  };

  const notify = () => {
    if (patch.scheduled) return;
    patch.scheduled = true;
    queueMicrotask(() => {
      patch.scheduled = false;
      for (const listener of patch.listeners) listener();
    });
  };

  // SWR's Cache type says these return void, but the app's cache may be a Map
  // whose `set` returns the map and `delete` a boolean. Pass those through so
  // observing never changes how the cache behaves.
  try {
    cache.set = (key: string, value: State): unknown => {
      const guard = patch.guards.get(key);
      const result: unknown = originalSet(key, guard ? guard.set(value) : value);
      notify();
      return result;
    };
    cache.delete = (key: string): unknown => {
      const result: unknown = originalDelete(key);
      patch.guards.get(key)?.delete();
      notify();
      return result;
    };
  } catch {
    // Frozen or sealed cache: assignment throws in strict mode.
    patch.restore();
    return undefined;
  }

  patches.set(cache, patch);
  return patch;
}

function restoreMethod(
  cache: Cache,
  name: 'set' | 'delete',
  original: PropertyDescriptor | undefined
): void {
  try {
    if (original) Object.defineProperty(cache, name, original);
    else delete (cache as Partial<Cache>)[name];
  } catch {
    // Nothing was patched on a frozen cache, so there's nothing to restore.
  }
}

function pollCache(cache: Cache, listener: () => void, interval: number): CacheObserver {
  let previous = snapshot(cache);
  const timer = setInterval(() => {
    const next = snapshot(cache);
    if (changed(previous, next)) {
      previous = next;
      listener();
    }
  }, interval);

  return {
    mode: 'poll',
    unsubscribe() {
      clearInterval(timer);
    }
  };
}

function snapshot(cache: Cache): Map<string, State | undefined> {
  const entries = new Map<string, State | undefined>();
  for (const key of cache.keys()) entries.set(key, cache.get(key));
  return entries;
}

function changed(a: Map<string, unknown>, b: Map<string, unknown>): boolean {
  if (a.size !== b.size) return true;
  // SWR replaces the entry object on every write, so reference checks suffice.
  for (const [key, value] of b) {
    if (a.get(key) !== value) return true;
  }
  return false;
}
