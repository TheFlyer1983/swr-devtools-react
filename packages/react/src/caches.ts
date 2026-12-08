import {
  canForceState,
  createCacheActions,
  createCacheStore,
  type CacheActions,
  type CacheActionsConfig,
  type CacheEntry,
  type CacheObserverMode,
  type CacheStore
} from '@swr-devtools-react/core';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useSWRConfig, type Cache } from 'swr';
import { cache as globalCache } from 'swr/_internal';

/** The live cache, and the actions on it, as the panel shows them. */
export interface CacheView {
  entries: CacheEntry[];
  mode: CacheObserverMode;
  actions: CacheActions;
  /**
   * Whether keys can be forced into loading or error states. False when
   * observing has fallen back to polling, since there's no `cache.set`
   * wrapper to hold the state, or SWR's state isn't the expected shape.
   */
  canForce: boolean;
}

/** One cache the panel can switch to. */
export interface CacheChoice {
  id: string;
  name: string;
}

/** Every cache the devtools can show, and the one they show. */
export interface DevtoolsCaches {
  view: CacheView;
  /** The nearest cache first, then registered ones in the order they mounted. */
  choices: CacheChoice[];
  selectedId: string;
  select: (id: string) => void;
}

interface Registration {
  name: string;
  config: CacheActionsConfig;
}

interface CacheSource extends CacheChoice {
  config: CacheActionsConfig;
}

let registered: readonly Registration[] = [];
const registryListeners = new Set<() => void>();

/**
 * Adds a cache to the devtools' switcher. Returns a function that removes it.
 * Used by `<SWRDevtoolsCache />`.
 */
export function registerCache(name: string, config: CacheActionsConfig): () => void {
  const registration: Registration = { name, config };
  updateRegistry([...registered, registration]);
  return () => updateRegistry(registered.filter((entry) => entry !== registration));
}

function updateRegistry(next: readonly Registration[]): void {
  registered = next;
  for (const listener of registryListeners) listener();
}

function subscribeRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => registryListeners.delete(listener);
}

const getRegistered = () => registered;

const ids = new WeakMap<Cache, string>();
let nextId = 0;

/**
 * One ID per cache object, whichever registrations list it. The panel closes
 * a key's details when the ID changes, so registering or unregistering the
 * cache already shown mustn't change it.
 */
function idFor(cache: Cache): string {
  let id = ids.get(cache);
  if (id === undefined) {
    id = `cache-${++nextId}`;
    ids.set(cache, id);
  }
  return id;
}

const stores = new WeakMap<Cache, CacheStore>();

/**
 * One store per cache, shared by every devtools instance, so switching away
 * from a cache and back keeps its ages.
 */
function storeFor(cache: Cache): CacheStore {
  let store = stores.get(cache);
  if (!store) {
    store = createCacheStore(cache);
    stores.set(cache, store);
  }
  return store;
}

/**
 * The nearest SWR cache and every cache registered with
 * `<SWRDevtoolsCache />`, watched for as long as the calling component is
 * mounted.
 *
 * SWR doesn't record when data changed, so the reader times changes itself
 * and can only time what it sees. Call this where it lives as long as
 * `<SWRDevtools />`, not inside the panel, so ages are right when the panel
 * opens, the way TanStack Query Devtools shows them. Watching a closed panel
 * is cheap: a wrapped `cache.set` and a batched re-read per cache.
 *
 * Every cache stays watched while another is shown, so a key forced in one
 * stays forced after switching away.
 */
export function useDevtoolsCaches(): DevtoolsCaches {
  const { cache, mutate, unload } = useSWRConfig();
  const nearest = useMemo<CacheActionsConfig>(
    () => ({ cache, mutate, unload }),
    [cache, mutate, unload]
  );
  const others = useSyncExternalStore(subscribeRegistry, getRegistered, getRegistered);
  const sources = useMemo(() => listSources(nearest, others), [nearest, others]);

  const [selectedCache, setSelectedCache] = useState<Cache | null>(null);
  // Falls back to the nearest cache when the chosen one's provider unmounts.
  const selected = sources.find((source) => source.config.cache === selectedCache) ?? sources[0];
  if (!selected) throw new Error('The nearest cache is always listed');

  useWatchCaches(sources);

  const store = storeFor(selected.config.cache);
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const actions = useMemo(() => createCacheActions(selected.config), [selected.config]);
  const mode = store.getMode();

  return {
    view: {
      entries,
      mode,
      actions,
      canForce: mode === 'patch' && canForceState(selected.config.cache)
    },
    choices: useMemo(() => sources.map(({ id, name }) => ({ id, name })), [sources]),
    selectedId: selected.id,
    select: (id) => {
      const source = sources.find((entry) => entry.id === id);
      if (source) setSelectedCache(source.config.cache);
    }
  };
}

/**
 * The nearest cache first, named after its registration if it has one, then
 * the other registered caches. A cache registered twice is listed once, under
 * its first name.
 */
function listSources(nearest: CacheActionsConfig, others: readonly Registration[]): CacheSource[] {
  const own = others.find((entry) => entry.config.cache === nearest.cache);
  const sources: CacheSource[] = [
    own
      ? { id: idFor(nearest.cache), ...own }
      : {
          id: idFor(nearest.cache),
          name: nearest.cache === globalCache ? 'Global' : 'Nearest',
          config: nearest
        }
  ];
  for (const entry of others) {
    if (!sources.some((source) => source.config.cache === entry.config.cache)) {
      sources.push({ id: idFor(entry.config.cache), ...entry });
    }
  }
  return sources;
}

/** Subscribes to each source's store, leaving the rest alone as sources come and go. */
function useWatchCaches(sources: readonly CacheSource[]): void {
  const watching = useRef(new Map<CacheStore, () => void>());

  useEffect(() => {
    const current = sources.map((source) => storeFor(source.config.cache));
    for (const store of current) {
      if (!watching.current.has(store)) watching.current.set(store, store.subscribe(noop));
    }
    for (const [store, unsubscribe] of watching.current) {
      if (!current.includes(store)) {
        unsubscribe();
        watching.current.delete(store);
      }
    }
  }, [sources]);

  useEffect(() => {
    const subscriptions = watching.current;
    return () => {
      for (const unsubscribe of subscriptions.values()) unsubscribe();
      subscriptions.clear();
    };
  }, []);
}

function noop(): void {}
