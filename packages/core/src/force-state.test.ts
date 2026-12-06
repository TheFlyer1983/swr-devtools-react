import type { Cache, State } from 'swr';
import { initCache, SWRGlobalState } from 'swr/_internal';
import { describe, expect, it } from 'vitest';
import {
  canForceState,
  checkForcedStates,
  forceState,
  getForcedState,
  restoreForcedStates,
  restoreState
} from './force-state.ts';
import { observeCache } from './observe-cache.ts';

const KEY = '/api/user';

/** A cache with SWR's state set up, as `<SWRConfig>` would give it. */
function swrCache(entries: [string, State][] = [[KEY, { data: 'Ada' }]]): Cache {
  const cache: Cache = new Map(entries);
  initCache(cache);
  return cache;
}

/** SWR's request table for the cache. */
function requests(cache: Cache): Record<string, unknown> {
  const state = SWRGlobalState.get(cache);
  if (!state) throw new Error('No SWR state');
  return state[2];
}

/** The promise the panel parked for KEY. */
function parkedPromise(cache: Cache): Promise<unknown> {
  const entry: unknown = requests(cache)[KEY];
  if (!Array.isArray(entry) || !(entry[0] instanceof Promise)) {
    throw new Error('No parked request');
  }
  return entry[0];
}

const fields = (state: State | undefined) => ({
  data: state?.data,
  error: state?.error,
  isLoading: state?.isLoading,
  isValidating: state?.isValidating
});

/** Observer notifications, and so the write checks, run in a microtask. */
const flush = () => Promise.resolve();

describe('forceState', () => {
  it('forces loading, parking a request, and restores the entry as it was', () => {
    const cache = swrCache([[KEY, { data: 'Ada', isLoading: false, isValidating: false }]]);

    const restore = forceState(cache, KEY, 'loading');

    expect(fields(cache.get(KEY))).toEqual({
      data: undefined,
      error: undefined,
      isLoading: true,
      isValidating: true
    });
    expect(requests(cache)[KEY]).toBeDefined();
    expect(getForcedState(cache, KEY)).toBe('loading');

    restore?.();

    expect(fields(cache.get(KEY))).toEqual({
      data: 'Ada',
      error: undefined,
      isLoading: false,
      isValidating: false
    });
    expect(requests(cache)[KEY]).toBeUndefined();
    expect(getForcedState(cache, KEY)).toBeUndefined();
  });

  it('forces error with a plain Error, clearing data and both flags', () => {
    const cache = swrCache();

    forceState(cache, KEY, 'error');

    const state = cache.get(KEY);
    expect(state?.error).toBeInstanceOf(Error);
    expect(state?.data).toBeUndefined();
    expect(state?.isLoading).toBe(false);
    expect(state?.isValidating).toBe(false);
    restoreState(cache, KEY);
  });

  it('settles the parked request on restore', async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');
    const parked = parkedPromise(cache);

    restoreState(cache, KEY);

    await expect(parked).resolves.toBeUndefined();
  });

  it('is idempotent per key', () => {
    const cache = swrCache();
    const restore = forceState(cache, KEY, 'loading');
    const parked = requests(cache)[KEY];

    const again = forceState(cache, KEY, 'loading');

    expect(requests(cache)[KEY]).toBe(parked);
    again?.();
    expect(cache.get(KEY)?.data).toBe('Ada');
    // The first restore is spent once the key is back.
    restore?.();
    expect(cache.get(KEY)?.data).toBe('Ada');
  });

  it('switches to the other state, keeping the original to restore', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    forceState(cache, KEY, 'error');

    expect(getForcedState(cache, KEY)).toBe('error');
    expect(cache.get(KEY)?.error).toBeInstanceOf(Error);
    restoreState(cache, KEY);
    expect(fields(cache.get(KEY))).toEqual(fields({ data: 'Ada' }));
  });

  it('switches in place even when a write while forced set isValidating', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'error');
    const parked = requests(cache)[KEY];
    cache.set(KEY, { ...cache.get(KEY), isValidating: true });

    expect(forceState(cache, KEY, 'loading')).toBeDefined();

    expect(getForcedState(cache, KEY)).toBe('loading');
    expect(requests(cache)[KEY]).toBe(parked);
    expect(fields(cache.get(KEY))).toEqual({
      data: undefined,
      error: undefined,
      isLoading: true,
      isValidating: true
    });
    // The switching write doesn't reach the shadow.
    restoreState(cache, KEY);
    expect(fields(cache.get(KEY))).toEqual(fields({ data: 'Ada', isValidating: true }));
  });

  it('refuses a key with a request in flight', () => {
    const cache = swrCache([[KEY, { data: 'Ada', isValidating: true }]]);

    expect(forceState(cache, KEY, 'loading')).toBeUndefined();
    expect(cache.get(KEY)?.data).toBe('Ada');
    expect(getForcedState(cache, KEY)).toBeUndefined();
  });

  it("refuses a cache SWR hasn't set up", () => {
    const cache: Cache = new Map([[KEY, { data: 'Ada' }]]);

    expect(canForceState(cache)).toBe(false);
    expect(forceState(cache, KEY, 'loading')).toBeUndefined();
  });

  it("refuses when SWR's request table isn't the shape it expects", () => {
    const cache: Cache = new Map([[KEY, { data: 'Ada' }]]);
    // @ts-expect-error -- a state tuple whose third item isn't a plain object.
    SWRGlobalState.set(cache, [{}, {}, new Map(), {}, {}, () => {}, () => {}]);

    expect(canForceState(cache)).toBe(false);
    expect(forceState(cache, KEY, 'loading')).toBeUndefined();
  });

  it("refuses a cache that can't be patched, since nothing could hold the state", () => {
    const cache = swrCache();
    Object.freeze(cache);

    expect(canForceState(cache)).toBe(true);
    expect(forceState(cache, KEY, 'loading')).toBeUndefined();
    expect(requests(cache)[KEY]).toBeUndefined();
  });

  it("still restores the cache after SWR's state for it is gone", () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    // What <SWRConfig> does when it unmounts.
    SWRGlobalState.delete(cache);
    restoreState(cache, KEY);

    expect(fields(cache.get(KEY))).toEqual(fields({ data: 'Ada' }));
    expect(getForcedState(cache, KEY)).toBeUndefined();
  });

  it('restores every forced key at once', () => {
    const cache = swrCache([
      [KEY, { data: 'Ada' }],
      ['/api/posts', { data: [] }]
    ]);
    forceState(cache, KEY, 'loading');
    forceState(cache, '/api/posts', 'error');

    restoreForcedStates(cache);

    expect(cache.get(KEY)?.data).toBe('Ada');
    expect(cache.get('/api/posts')?.data).toEqual([]);
    expect(requests(cache)).toEqual({});
  });
});

describe('the guard while forced', () => {
  it('keeps the forced fields on other writes, letting other fields through', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    // `_k` is the field a mounting hook writes; SWR's State type leaves it out.
    const write: State & { _k: string } = {
      ...cache.get(KEY),
      data: 'late',
      error: new Error('late'),
      _k: 'k'
    };
    cache.set(KEY, write);

    const state = cache.get(KEY);
    expect(fields(state)).toEqual({
      data: undefined,
      error: undefined,
      isLoading: true,
      isValidating: true
    });
    expect(state).toHaveProperty('_k', 'k');
    restoreState(cache, KEY);
  });

  it('restores the latest writes made while forced', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'error');
    const error = new Error('real');

    cache.set(KEY, { ...cache.get(KEY), data: 'Grace' });
    cache.set(KEY, { ...cache.get(KEY), error });
    restoreState(cache, KEY);

    expect(fields(cache.get(KEY))).toEqual(fields({ data: 'Grace', error }));
  });

  // Known limit, stated in the spec: forced loading already has no error, so
  // a write clearing the old error looks like no change.
  it('misses a write that sets a field to its forced value', () => {
    const old = new Error('old');
    const cache = swrCache([[KEY, { data: 'Ada', error: old }]]);
    forceState(cache, KEY, 'loading');

    cache.set(KEY, { ...cache.get(KEY), data: 'Grace', error: undefined });
    restoreState(cache, KEY);

    expect(cache.get(KEY)?.data).toBe('Grace');
    expect(cache.get(KEY)?.error).toBe(old);
  });

  it('stays installed while another observer comes and goes', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    observeCache(cache, () => {}).unsubscribe();
    cache.set(KEY, { ...cache.get(KEY), data: 'late' });

    expect(cache.get(KEY)?.data).toBeUndefined();
    restoreState(cache, KEY);
  });

  it('unpatches the cache once nothing is forced or observed', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');
    expect(Object.hasOwn(cache, 'set')).toBe(true);

    restoreState(cache, KEY);

    expect(Object.hasOwn(cache, 'set')).toBe(false);
  });
});

describe('when something else ends the forced state', () => {
  it('writes the shadow back when the parked request is removed without a write', () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');
    const parked = parkedPromise(cache);

    // What a mutate(key) does while SWR is paused.
    delete requests(cache)[KEY];
    checkForcedStates(cache);

    expect(getForcedState(cache, KEY)).toBeUndefined();
    expect(fields(cache.get(KEY))).toEqual(fields({ data: 'Ada' }));
    return expect(parked).resolves.toBeUndefined();
  });

  it("writes only data and error when a newer request owns the key, and keeps that request's entry", async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'error');
    const newer = [Promise.resolve('new'), Number.MAX_SAFE_INTEGER];

    // What a revalidation does: replace the request, then mark it validating.
    requests(cache)[KEY] = newer;
    cache.set(KEY, { ...cache.get(KEY), isValidating: true });
    expect(cache.get(KEY)?.isValidating).toBe(true);
    await flush();

    expect(getForcedState(cache, KEY)).toBeUndefined();
    expect(fields(cache.get(KEY))).toEqual({
      data: 'Ada',
      error: undefined,
      isLoading: false,
      isValidating: true
    });
    expect(requests(cache)[KEY]).toBe(newer);
  });

  it('keeps the flags of a request that started before replacing the parked one', async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'error');

    // An onErrorRetry calling revalidate({ dedupe: false }): the start write
    // lands while the parked request is still there, then the request replaces it.
    cache.set(KEY, { ...cache.get(KEY), isValidating: true, isLoading: true });
    expect(cache.get(KEY)?.isValidating).toBe(false);
    requests(cache)[KEY] = [new Promise(() => {}), Number.MAX_SAFE_INTEGER];
    await flush();

    expect(fields(cache.get(KEY))).toEqual({
      data: 'Ada',
      error: undefined,
      isLoading: true,
      isValidating: true
    });
  });

  it("doesn't bring back overridden flags once a later write went through", async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    // A late rejection while forced, then mutate(key) starting a new request.
    cache.set(KEY, { ...cache.get(KEY), isValidating: false, isLoading: false });
    delete requests(cache)[KEY];
    cache.set(KEY, { ...cache.get(KEY), isValidating: true });
    requests(cache)[KEY] = [new Promise(() => {}), Number.MAX_SAFE_INTEGER];
    await flush();

    expect(cache.get(KEY)?.isValidating).toBe(true);
  });

  it('writes nothing back when the key was deleted', async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    // What unload() does.
    delete requests(cache)[KEY];
    cache.delete(KEY);
    await flush();

    expect(getForcedState(cache, KEY)).toBeUndefined();
    expect(cache.get(KEY)).toBeUndefined();
  });

  it('writes nothing back when the key is deleted and written again before the check', async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    // unload({ revalidate: true }): the key is emptied, then a fresh request starts.
    delete requests(cache)[KEY];
    cache.delete(KEY);
    cache.set(KEY, { isLoading: true, isValidating: true });
    await flush();

    expect(getForcedState(cache, KEY)).toBeUndefined();
    expect(fields(cache.get(KEY))).toEqual({
      data: undefined,
      error: undefined,
      isLoading: true,
      isValidating: true
    });
  });

  it('ends on a direct delete, removing the parked request', async () => {
    const cache = swrCache();
    forceState(cache, KEY, 'loading');

    cache.delete(KEY);
    await flush();

    expect(getForcedState(cache, KEY)).toBeUndefined();
    expect(requests(cache)[KEY]).toBeUndefined();
  });
});
