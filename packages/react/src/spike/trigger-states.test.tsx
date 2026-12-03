import { act, render, screen, waitFor } from '@testing-library/react';
import { Component, Suspense, type ReactNode } from 'react';
import useSWR, { SWRConfig, useSWRConfig, type Cache, type SWRConfiguration } from 'swr';
import { createCacheHelper, getTimestamp, SWRGlobalState } from 'swr/_internal';
import useSWRInfinite from 'swr/infinite';
import useSWRSubscription from 'swr/subscription';
import { describe, expect, it, vi } from 'vitest';

// Spike for #22. Prototypes only; removed before merging.

const KEY = '/api/user';

type Info = { data?: unknown; error?: unknown; isLoading?: boolean; isValidating?: boolean };

/** Writes through SWR's own setter, so subscribed hooks are notified. */
function write(cache: Cache, key: string, info: Info) {
  const [, set] = createCacheHelper(cache, key);
  set(info);
}

function forceLoading(cache: Cache, key: string) {
  write(cache, key, { data: undefined, error: undefined, isLoading: true, isValidating: true });
}

function forceError(cache: Cache, key: string, error: unknown, { keepData = true } = {}) {
  write(cache, key, {
    ...(keepData ? {} : { data: undefined }),
    error,
    isLoading: false,
    isValidating: false
  });
}

/**
 * Parks a never-settling request in SWR's request table (`FETCH`, the third
 * item of the cache's state), so deduped revalidations wait on it instead of
 * fetching. Returns a release function.
 */
function lock(cache: Cache, key: string) {
  const fetches = (SWRGlobalState.get(cache) as unknown[])[2] as Record<string, unknown>;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  const entry = [pending, getTimestamp()];
  fetches[key] = entry;
  return () => {
    if (fetches[key] === entry) delete fetches[key];
    release();
  };
}

function snapshot(cache: Cache, key: string): Info {
  const { data, error, isLoading, isValidating } = cache.get(key) ?? {};
  return { data, error, isLoading, isValidating };
}

function restore(cache: Cache, key: string, before: Info) {
  write(cache, key, {
    data: before.data,
    error: before.error,
    isLoading: before.isLoading ?? false,
    isValidating: before.isValidating ?? false
  });
}

function show({
  data,
  error,
  isLoading
}: {
  data?: unknown;
  error?: unknown;
  isLoading?: boolean;
}) {
  if (isLoading) return 'loading';
  if (error)
    return `error:${(error as Error).message}${data ? `+data:${JSON.stringify(data)}` : ''}`;
  return `data:${JSON.stringify(data)}`;
}

function User({ fetcher, config }: { fetcher: () => Promise<unknown>; config?: SWRConfiguration }) {
  const swr = useSWR(KEY, fetcher, config);
  return <p data-testid="user">{show(swr)}</p>;
}

function setup(ui: ReactNode, config: SWRConfiguration = {}) {
  const holder: { cache?: Cache } = {};
  function Grab() {
    holder.cache = useSWRConfig().cache;
    return null;
  }
  const result = render(
    <SWRConfig
      value={{
        provider: () => new Map(),
        dedupingInterval: 0,
        focusThrottleInterval: 0,
        ...config
      }}
    >
      <Grab />
      {ui}
    </SWRConfig>
  );
  return { ...result, cache: () => holder.cache! };
}

/** React 19 only resolves a suspended first render inside an async act. */
async function setupSuspense(ui: ReactNode, config: SWRConfiguration = {}) {
  let result!: ReturnType<typeof setup>;
  await act(async () => {
    result = setup(ui, config);
  });
  return result;
}

const ready = async (text = 'data:{"n":1}') =>
  waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent(text));

const tick = (ms = 20) => act(() => new Promise((r) => setTimeout(r, ms)));

describe('spike #22: forcing loading / error through the cache', () => {
  describe('public APIs', () => {
    it('cache.set alone does not re-render hooks', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      act(() => {
        cache().set(KEY, { ...cache().get(KEY), isLoading: true, data: undefined });
      });
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":1}');
    });

    it('mutate with a rejected promise does not put the error in the cache', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      const { mutate } = { mutate: (SWRGlobalState.get(cache()) as unknown[])[4] as Function };
      await act(async () => {
        await mutate(KEY, Promise.reject(new Error('boom')), { revalidate: false }).catch(() => {});
      });
      expect(cache().get(KEY)?.error).toBeUndefined();
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":1}');
    });
  });

  describe("SWR's setter", () => {
    it('forced loading re-renders the hook as loading', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      act(() => forceLoading(cache(), KEY));
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
    });

    it('forced error re-renders the hook with the error, keeping data', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      act(() => forceError(cache(), KEY, new Error('forced')));
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced+data:{"n":1}');
    });

    it('restoring the snapshot renders the original state, without a fetch', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      const before = snapshot(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      act(() => restore(cache(), KEY, before));
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":1}');
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('does not fire onError or error retries', async () => {
      const onError = vi.fn();
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} />, { onError, errorRetryInterval: 5 });
      await ready();
      act(() => forceError(cache(), KEY, new Error('forced')));
      await tick(50);
      expect(onError).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });

  describe('what ends a forced state', () => {
    it('without a lock, a focus revalidation refetches and overwrites forced loading', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      act(() => forceLoading(cache(), KEY));
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await ready();
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('without a lock, a focus revalidation overwrites forced error', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      act(() => forceError(cache(), KEY, new Error('forced')));
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await ready();
    });

    it('with a lock, focus, reconnect and polling do not end forced loading', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} config={{ refreshInterval: 10 }} />);
      await ready();
      const calls = fetcher.mock.calls.length;
      const unlock = lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      act(() => void window.dispatchEvent(new Event('online')));
      await tick(80);
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      expect(fetcher).toHaveBeenCalledTimes(calls);
      unlock();
    });

    it('with a lock, focus does not end forced error', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      const unlock = lock(cache(), KEY);
      act(() => forceError(cache(), KEY, new Error('forced'), { keepData: false }));
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await tick(50);
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced');
      expect(fetcher).toHaveBeenCalledTimes(1);
      unlock();
    });

    it('with a lock, a request already in flight is discarded instead of overwriting', async () => {
      let resolve!: (v: unknown) => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(() => new Promise((r) => (resolve = r)));
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      const unlock = lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      await act(async () => resolve({ n: 2 }));
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      unlock();
    });

    it('mutate(key), e.g. the panel or the app revalidating, still ends a locked state', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      const mutate = (SWRGlobalState.get(cache()) as unknown[])[4] as (
        k: string
      ) => Promise<unknown>;
      await act(() => mutate(KEY));
      await ready();
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('unlock + restore puts back the original state, and later revalidations work again', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      const before = snapshot(cache(), KEY);
      const unlock = lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      act(() => {
        unlock();
        restore(cache(), KEY, before);
      });
      await ready();
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    });
  });

  describe('existing panel actions on a forced key', () => {
    const mutateOf = (cache: Cache) =>
      (SWRGlobalState.get(cache) as unknown[])[4] as (
        k: string,
        d: unknown,
        o: { revalidate: boolean }
      ) => Promise<unknown>;

    it('Edit data (mutate without revalidate) on forced loading leaves isLoading stuck', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      await act(() => mutateOf(cache())(KEY, { n: 9 }, { revalidate: false }));
      expect(cache().get(KEY)?.isLoading).toBe(true);
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
    });

    it('Delete (mutate without revalidate) leaves the lock, so a remount waits forever', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const holder: { cache?: Cache } = {};
      function Grab() {
        holder.cache = useSWRConfig().cache;
        return null;
      }
      const wrap = (shown: boolean) => (
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <Grab />
          {shown && <User fetcher={fetcher} />}
        </SWRConfig>
      );
      const view = render(wrap(true));
      await ready();
      lock(holder.cache!, KEY);
      act(() => forceLoading(holder.cache!, KEY));
      await act(() => mutateOf(holder.cache!)(KEY, undefined, { revalidate: false }));
      holder.cache!.delete(KEY);
      view.rerender(wrap(false));
      view.rerender(wrap(true));
      await tick(50);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
    });
  });

  describe('review follow-ups (CodeRabbit on #118)', () => {
    const fetchesOf = (cache: Cache) =>
      (SWRGlobalState.get(cache) as unknown[])[2] as Record<string, unknown>;
    const mutateOf = (cache: Cache) =>
      (SWRGlobalState.get(cache) as unknown[])[4] as (k: string) => Promise<unknown>;

    /** Like lock, but exposes the entry and settling separately from removal. */
    function park(cache: Cache, key: string) {
      let settle!: () => void;
      const pending = new Promise<void>((resolve) => (settle = resolve));
      const entry = [pending, getTimestamp()];
      fetchesOf(cache)[key] = entry;
      return { entry, settle };
    }

    it('fallbackData: forced loading keeps showing the fallback as data', async () => {
      function Fb() {
        const swr = useSWR(KEY, async () => ({ n: 1 }), { fallbackData: { n: 0 } });
        return <p data-testid="user">{`${String(swr.isLoading)}|${JSON.stringify(swr.data)}`}</p>;
      }
      const { cache } = setup(<Fb />);
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('false|{"n":1}'));
      lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      expect(screen.getByTestId('user')).toHaveTextContent('true|{"n":0}');
    });

    it('fallbackData + suspense: forced error with data cleared does not reach the boundary', async () => {
      class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
        state: { error?: Error } = {};
        static getDerivedStateFromError(error: Error) {
          return { error };
        }
        render() {
          return this.state.error ? <p data-testid="boundary" /> : this.props.children;
        }
      }
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { cache } = await setupSuspense(
        <Boundary>
          <Suspense fallback={null}>
            <User
              fetcher={async () => ({ n: 1 })}
              config={{ suspense: true, fallbackData: { n: 0 } }}
            />
          </Suspense>
        </Boundary>
      );
      await ready();
      lock(cache(), KEY);
      await act(async () => forceError(cache(), KEY, new Error('forced'), { keepData: false }));
      expect(screen.queryByTestId('boundary')).toBeNull();
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced+data:{"n":0}');
    });

    it('an in-flight request that rejects ends forced loading, and leaves the parked entry', async () => {
      let reject!: (e: unknown) => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(() => new Promise((_, r) => (reject = r)))
        .mockResolvedValue({ n: 1 });
      const { cache } = setup(<User fetcher={fetcher} />, { shouldRetryOnError: false });
      await ready();
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      const { entry } = park(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      await act(async () => reject(new Error('real')));
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('error:real');
      expect(fetchesOf(cache())[KEY]).toBe(entry);
      // The parked entry outlives the forced state, so automatic revalidation stays blocked.
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await tick(50);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('a snapshot taken mid-request restores to validating with nothing in flight', async () => {
      let resolve!: (v: unknown) => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
        .mockResolvedValue({ n: 3 });
      function Flags() {
        const swr = useSWR(KEY, fetcher);
        return (
          <p data-testid="user">{`${String(swr.isValidating)}|${JSON.stringify(swr.data)}`}</p>
        );
      }
      const { cache } = setup(<Flags />);
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('false|{"n":1}'));
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('true|{"n":1}'));
      const before = snapshot(cache(), KEY);
      expect(before.isValidating).toBe(true);
      const unlock = lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      await act(async () => resolve({ n: 2 }));
      act(() => {
        unlock();
        restore(cache(), KEY, before);
      });
      await tick(50);
      expect(screen.getByTestId('user')).toHaveTextContent('true|{"n":1}');
      expect(fetcher).toHaveBeenCalledTimes(2);
      // Revalidating after restore finishes it.
      await act(() => mutateOf(cache())(KEY));
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('false|{"n":3}'));
    });

    it('polling stops after mutate ends a forced state, unless the parked promise is settled', async () => {
      const run = async (settleAfterMutate: boolean) => {
        const fetcher = vi.fn(async () => ({ n: 1 }));
        const view = setup(<User fetcher={fetcher} config={{ refreshInterval: 10 }} />);
        await ready();
        const { settle } = park(view.cache(), KEY);
        act(() => forceLoading(view.cache(), KEY));
        await tick(30);
        await act(() => mutateOf(view.cache())(KEY));
        await ready();
        if (settleAfterMutate) settle();
        const calls = fetcher.mock.calls.length;
        await tick(80);
        const extra = fetcher.mock.calls.length - calls;
        view.unmount();
        return extra;
      };
      expect(await run(false)).toBe(0);
      expect(await run(true)).toBeGreaterThan(0);
    });

    it('while paused, mutate removes the parked entry with no cache write, and polling stays dead', async () => {
      const paused = { value: false };
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = setup(<User fetcher={fetcher} config={{ refreshInterval: 10 }} />, {
        isPaused: () => paused.value
      });
      await ready();
      const { entry, settle } = park(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      await tick(30);

      const subscribe = (SWRGlobalState.get(cache()) as unknown[])[6] as (
        k: string,
        cb: () => void
      ) => () => void;
      const writes = vi.fn();
      const unsubscribe = subscribe(KEY, writes);
      paused.value = true;
      await act(() => mutateOf(cache())(KEY));
      unsubscribe();
      expect(fetchesOf(cache())[KEY]).toBeUndefined();
      expect(fetchesOf(cache())[KEY]).not.toBe(entry);
      expect(writes).not.toHaveBeenCalled();
      expect(screen.getByTestId('user')).toHaveTextContent('loading');

      paused.value = false;
      const calls = fetcher.mock.calls.length;
      await tick(80);
      expect(fetcher).toHaveBeenCalledTimes(calls);
      // Settling on a timer check, with no write to react to, revives polling.
      settle();
      await waitFor(() => expect(fetcher.mock.calls.length).toBeGreaterThan(calls));
    });
  });

  describe('overlapping requests: tracking + queued force', () => {
    const stateOf = (cache: Cache) => SWRGlobalState.get(cache) as unknown[];
    const fetchesOf = (cache: Cache) => stateOf(cache)[2] as Record<string, unknown>;
    const mutateOf = (cache: Cache) => stateOf(cache)[4] as (k: string) => Promise<unknown>;
    const subscribeOf = (cache: Cache) =>
      stateOf(cache)[6] as (k: string, cb: () => void) => () => void;

    /**
     * Tracks every request SWR starts for a key, including ones a later
     * `mutate(key)` replaced in FETCH, and applies a requested force only once
     * all of them have settled. SWR writes the cache just before it puts a
     * request in FETCH, so FETCH is read in a microtask after each write.
     */
    function createForcer(cache: Cache, key: string) {
      const seen = new WeakSet<object>();
      const pending = new Set<Promise<unknown>>();
      let queued: (() => void) | undefined;
      let unlock: (() => void) | undefined;
      const flush = () => {
        if (pending.size || !queued) return;
        const run = queued;
        queued = undefined;
        run();
      };
      const check = () => {
        const entry = fetchesOf(cache)[key];
        if (!Array.isArray(entry) || seen.has(entry)) return;
        seen.add(entry);
        const promise = Promise.resolve(entry[0]);
        pending.add(promise);
        const done = () => {
          pending.delete(promise);
          flush();
        };
        promise.then(done, done);
      };
      const unsubscribe = subscribeOf(cache)(key, () => queueMicrotask(check));
      const apply = (force: () => void) => {
        unlock = lock(cache, key);
        seen.add(fetchesOf(cache)[key] as object);
        force();
      };
      return {
        pendingCount: () => pending.size,
        /** Forces now if nothing is in flight, otherwise queues. Returns cancel. */
        request(force: () => void) {
          queued = () => apply(force);
          flush();
          return () => {
            queued = undefined;
          };
        },
        isQueued: () => queued !== undefined,
        dispose() {
          unsubscribe();
          unlock?.();
        }
      };
    }

    /** CodeRabbit's sequence: A in flight, mutate starts B, B finishes first. */
    async function overlap(settleA: 'reject' | 'resolve') {
      let finishA!: () => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              finishA = () =>
                settleA === 'reject' ? reject(new Error('A failed')) : resolve({ n: 'A' });
            })
        )
        .mockResolvedValueOnce({ n: 2 })
        .mockResolvedValue({ n: 3 });
      const view = setup(<User fetcher={fetcher} />, { shouldRetryOnError: false });
      await ready();
      return { ...view, fetcher, finishA: () => finishA() };
    }

    async function startOverlap(cache: Cache) {
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(cache.get(KEY)?.isValidating).toBe(true));
      await act(() => mutateOf(cache)(KEY));
      await ready('data:{"n":2}');
      expect(cache.get(KEY)?.isValidating).toBe(false);
    }

    it('reproduces the gap: forcing once isValidating is false, A rejecting ends the state', async () => {
      const { cache, finishA } = await overlap('reject');
      await startOverlap(cache());
      lock(cache(), KEY);
      act(() => forceLoading(cache(), KEY));
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      await act(async () => finishA());
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('error:A failed');
    });

    it('tracks A after B replaced it in FETCH', async () => {
      const { cache, finishA } = await overlap('reject');
      const forcer = createForcer(cache(), KEY);
      await startOverlap(cache());
      expect(forcer.pendingCount()).toBe(1);
      await act(async () => finishA());
      await tick();
      expect(forcer.pendingCount()).toBe(0);
      forcer.dispose();
    });

    it.each(['reject', 'resolve'] as const)(
      'a queued force applies after A %ss, and holds',
      async (settleA) => {
        const { cache, fetcher, finishA } = await overlap(settleA);
        const forcer = createForcer(cache(), KEY);
        await startOverlap(cache());
        act(() => void forcer.request(() => forceLoading(cache(), KEY)));
        expect(forcer.isQueued()).toBe(true);
        expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":2}');

        await act(async () => finishA());
        await tick();
        expect(forcer.isQueued()).toBe(false);
        expect(screen.getByTestId('user')).toHaveTextContent('loading');

        const calls = fetcher.mock.calls.length;
        await tick(5);
        act(() => void window.dispatchEvent(new Event('focus')));
        await tick(50);
        expect(screen.getByTestId('user')).toHaveTextContent('loading');
        expect(fetcher).toHaveBeenCalledTimes(calls);
        forcer.dispose();
      }
    );

    it('applies at once when nothing is in flight', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      const forcer = createForcer(cache(), KEY);
      await tick(5);
      act(() => void forcer.request(() => forceLoading(cache(), KEY)));
      expect(forcer.isQueued()).toBe(false);
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      forcer.dispose();
    });

    it('cancelling a queued force leaves the key alone', async () => {
      const { cache, finishA } = await overlap('resolve');
      const forcer = createForcer(cache(), KEY);
      await startOverlap(cache());
      let cancel!: () => void;
      act(() => void (cancel = forcer.request(() => forceLoading(cache(), KEY))));
      cancel();
      await act(async () => finishA());
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":2}');
      forcer.dispose();
    });

    it('with polling, the queued force lands before the next poll starts', async () => {
      let finish!: () => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(() => new Promise((r) => (finish = () => r({ n: 2 }))))
        .mockResolvedValue({ n: 3 });
      const { cache } = setup(<User fetcher={fetcher} config={{ refreshInterval: 10 }} />);
      await ready();
      const forcer = createForcer(cache(), KEY);
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(forcer.pendingCount()).toBe(1));
      act(() => void forcer.request(() => forceLoading(cache(), KEY)));
      expect(forcer.isQueued()).toBe(true);
      await act(async () => finish());
      await tick(80);
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      expect(fetcher).toHaveBeenCalledTimes(2);
      forcer.dispose();
    });
  });

  describe('overlapping requests: guard in the set wrapper', () => {
    const stateOf = (cache: Cache) => SWRGlobalState.get(cache) as unknown[];
    const fetchesOf = (cache: Cache) => stateOf(cache)[2] as Record<string, unknown>;
    const mutateOf = (cache: Cache) =>
      stateOf(cache)[4] as (k: string, ...rest: unknown[]) => Promise<unknown>;

    const FORCED_LOADING: Info = {
      data: undefined,
      error: undefined,
      isLoading: true,
      isValidating: true
    };

    /**
     * Parks a request, then wraps `cache.set` so that while the parked entry
     * is still the key's FETCH entry, every write to the key keeps the forced
     * fields. Once SWR removes or replaces the parked entry, writes pass.
     */
    function forceGuarded(cache: Cache, key: string, forced: Info) {
      const original = cache.set;
      let release!: () => void;
      const pending = new Promise<void>((resolve) => (release = resolve));
      const entry = [pending, getTimestamp()];
      fetchesOf(cache)[key] = entry;
      const guarded = (k: string, value: unknown) => {
        const next =
          k === key && fetchesOf(cache)[key] === entry
            ? { ...(value as object), ...forced }
            : value;
        return original.call(cache, k, next as never);
      };
      cache.set = guarded as typeof cache.set;
      write(cache, key, forced);
      return {
        active: () => fetchesOf(cache)[key] === entry,
        restore(before: Info) {
          if (fetchesOf(cache)[key] === entry) delete fetchesOf(cache)[key];
          release();
          cache.set = original;
          if (before) restore(cache, key, before);
        }
      };
    }

    async function overlap(settleA: 'reject' | 'resolve') {
      let finishA!: () => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              finishA = () =>
                settleA === 'reject' ? reject(new Error('A failed')) : resolve({ n: 'A' });
            })
        )
        .mockResolvedValueOnce({ n: 2 })
        .mockResolvedValue({ n: 3 });
      const view = setup(<User fetcher={fetcher} />, { shouldRetryOnError: false });
      await ready();
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(view.cache().get(KEY)?.isValidating).toBe(true));
      await act(() => mutateOf(view.cache())(KEY));
      await ready('data:{"n":2}');
      expect(view.cache().get(KEY)?.isValidating).toBe(false);
      return { ...view, fetcher, finishA: () => finishA() };
    }

    it.each(['reject', 'resolve'] as const)(
      'forcing once B finishes holds when A %ss, with no re-render',
      async (settleA) => {
        const { cache, fetcher, finishA } = await overlap(settleA);
        const renders = vi.fn();
        let guard!: ReturnType<typeof forceGuarded>;
        act(() => void (guard = forceGuarded(cache(), KEY, FORCED_LOADING)));
        expect(screen.getByTestId('user')).toHaveTextContent('loading');
        const node = screen.getByTestId('user');
        const observer = new MutationObserver(renders);
        observer.observe(node, { childList: true, characterData: true, subtree: true });

        await act(async () => finishA());
        await tick();
        expect(screen.getByTestId('user')).toHaveTextContent('loading');
        expect(renders).not.toHaveBeenCalled();
        observer.disconnect();

        const calls = fetcher.mock.calls.length;
        await tick(5);
        act(() => void window.dispatchEvent(new Event('focus')));
        await tick(50);
        expect(screen.getByTestId('user')).toHaveTextContent('loading');
        expect(fetcher).toHaveBeenCalledTimes(calls);
        guard.restore({ data: { n: 2 } });
      }
    );

    it('restore gives back the snapshot from after B, the same state SWR showed before forcing', async () => {
      const { cache, finishA } = await overlap('resolve');
      const before = snapshot(cache(), KEY);
      const guard = forceGuarded(cache(), KEY, FORCED_LOADING);
      await act(async () => finishA());
      await tick();
      act(() => guard.restore(before));
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":2}');
      expect(cache().get(KEY)?.isValidating).toBe(false);
    });

    it('Revalidate while guarded ends the forced state and its writes pass through', async () => {
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockResolvedValue({ n: 5 });
      const { cache } = setup(<User fetcher={fetcher} />);
      await ready();
      const guard = forceGuarded(cache(), KEY, FORCED_LOADING);
      await act(() => mutateOf(cache())(KEY));
      await ready('data:{"n":5}');
      expect(guard.active()).toBe(false);
      guard.restore(undefined as unknown as Info);
    });

    it("the app's own mutate(key, data, false) is overridden while forced", async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      const guard = forceGuarded(cache(), KEY, FORCED_LOADING);
      await act(() => mutateOf(cache())(KEY, { n: 9 }, false));
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      guard.restore({ data: { n: 1 } });
    });

    it('a second hook mounting while guarded shows loading, and its _k write goes through', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const holder: { cache?: Cache } = {};
      function Grab() {
        holder.cache = useSWRConfig().cache;
        return null;
      }
      const wrap = (second: boolean) => (
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <Grab />
          <User fetcher={fetcher} />
          {second && <User fetcher={fetcher} />}
        </SWRConfig>
      );
      const view = render(wrap(false));
      await ready();
      const guard = forceGuarded(holder.cache!, KEY, FORCED_LOADING);
      view.rerender(wrap(true));
      await tick(30);
      expect(fetcher).toHaveBeenCalledTimes(1);
      screen.getAllByTestId('user').forEach((el) => expect(el).toHaveTextContent('loading'));
      expect(holder.cache!.get(KEY)?._k).toBe(KEY);
      guard.restore({ data: { n: 1 } });
    });

    it('after a paused mutate removes the parked entry, writes pass through again', async () => {
      const paused = { value: false };
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockResolvedValue({ n: 7 });
      const { cache } = setup(<User fetcher={fetcher} />, { isPaused: () => paused.value });
      await ready();
      const guard = forceGuarded(cache(), KEY, FORCED_LOADING);
      paused.value = true;
      await act(() => mutateOf(cache())(KEY));
      expect(guard.active()).toBe(false);
      paused.value = false;
      await act(() => mutateOf(cache())(KEY));
      await ready('data:{"n":7}');
      guard.restore(undefined as unknown as Info);
    });
  });

  describe('guard with restore to the latest real write', () => {
    const stateOf = (cache: Cache) => SWRGlobalState.get(cache) as unknown[];
    const fetchesOf = (cache: Cache) => stateOf(cache)[2] as Record<string, unknown>;
    const mutateOf = (cache: Cache) =>
      stateOf(cache)[4] as (k: string, ...rest: unknown[]) => Promise<unknown>;
    const FIELDS = ['data', 'error', 'isLoading', 'isValidating'] as const;

    /**
     * Like forceGuarded, but keeps a shadow of what the entry would be without
     * the panel. SWR merges each write into the guarded entry it reads back,
     * so the real change is the fields that differ from what's stored.
     */
    function forceShadowed(cache: Cache, key: string, forced: Info) {
      const original = cache.set;
      let release!: () => void;
      const pending = new Promise<void>((resolve) => (release = resolve));
      const entry = [pending, getTimestamp()];
      const shadow: Info = snapshot(cache, key);
      fetchesOf(cache)[key] = entry;
      const guarded = (k: string, value: unknown) => {
        if (k !== key || fetchesOf(cache)[key] !== entry) {
          return original.call(cache, k, value as never);
        }
        const stored = (cache.get(key) ?? {}) as Record<string, unknown>;
        const next = value as Record<string, unknown>;
        for (const field of FIELDS) {
          if (next[field] !== stored[field])
            (shadow as Record<string, unknown>)[field] = next[field];
        }
        return original.call(cache, k, { ...next, ...forced } as never);
      };
      write(cache, key, forced);
      cache.set = guarded as typeof cache.set;
      return {
        shadow: () => ({ ...shadow }),
        restore() {
          if (fetchesOf(cache)[key] === entry) delete fetchesOf(cache)[key];
          release();
          cache.set = original;
          restore(cache, key, shadow);
        },
        /**
         * Cleanup when something else removed the parked entry. Puts the
         * shadow back so forced fields don't linger, but leaves the flags to a
         * newer request if one is in flight, and leaves a removed key removed.
         */
        endIfReplaced() {
          if (fetchesOf(cache)[key] === entry) return false;
          release();
          cache.set = original;
          if (cache.get(key) === undefined) return true;
          const newer = fetchesOf(cache)[key] !== undefined;
          write(
            cache,
            key,
            newer
              ? { data: shadow.data, error: shadow.error }
              : {
                  data: shadow.data,
                  error: shadow.error,
                  isLoading: shadow.isLoading ?? false,
                  isValidating: shadow.isValidating ?? false
                }
          );
          return true;
        }
      };
    }

    it('paused mutate ends the hold with no write; cleanup puts the shadow back', async () => {
      const paused = { value: false };
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />, {
        isPaused: () => paused.value
      });
      await ready();
      let forced!: ReturnType<typeof forceShadowed>;
      act(() => void (forced = forceShadowed(cache(), KEY, FORCED_LOADING)));
      paused.value = true;
      await act(() => mutateOf(cache())(KEY));
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      let ended = false;
      act(() => void (ended = forced.endIfReplaced()));
      expect(ended).toBe(true);
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":1}');
      expect(cache().get(KEY)?.isValidating).toBe(false);
    });

    it('a newer request keeps its flags; if it rejects, the hook shows its error with the shadow data', async () => {
      let rejectB!: () => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(
          () => new Promise((_, reject) => (rejectB = () => reject(new Error('B failed'))))
        );
      function Flags() {
        const swr = useSWR(KEY, fetcher, { shouldRetryOnError: false });
        return (
          <p data-testid="user">{`${String(swr.isValidating)}|${show({ data: swr.data, error: swr.error })}`}</p>
        );
      }
      const { cache } = setup(<Flags />);
      await waitFor(() =>
        expect(screen.getByTestId('user')).toHaveTextContent('false|data:{"n":1}')
      );
      let forced!: ReturnType<typeof forceShadowed>;
      act(
        () =>
          void (forced = forceShadowed(cache(), KEY, {
            data: undefined,
            error: new Error('forced'),
            isLoading: false,
            isValidating: false
          }))
      );
      let pending!: Promise<unknown>;
      act(() => void (pending = mutateOf(cache())(KEY).catch(() => {})));
      act(() => void forced.endIfReplaced());
      expect(screen.getByTestId('user')).toHaveTextContent('true|data:{"n":1}');
      await act(async () => {
        rejectB();
        await pending;
      });
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('false|error:B failed+data:{"n":1}');
    });

    it('after unload, cleanup leaves the key removed', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      let forced!: ReturnType<typeof forceShadowed>;
      act(() => void (forced = forceShadowed(cache(), KEY, FORCED_LOADING)));
      const unload = stateOf(cache())[7] as (o: { revalidate: boolean }) => void;
      act(() => unload({ revalidate: false }));
      act(() => void forced.endIfReplaced());
      expect(cache().get(KEY)).toBeUndefined();
    });

    const FORCED_LOADING: Info = {
      data: undefined,
      error: undefined,
      isLoading: true,
      isValidating: true
    };

    it('the panel’s own forcing write does not touch the shadow', async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      let forced!: ReturnType<typeof forceShadowed>;
      act(() => void (forced = forceShadowed(cache(), KEY, FORCED_LOADING)));
      expect(forced.shadow()).toEqual({
        data: { n: 1 },
        error: undefined,
        isLoading: false,
        isValidating: false
      });
      act(() => forced.restore());
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":1}');
    });

    it('useSWRSubscription: with the guard, messages do not clear a forced error; restore shows the latest message', async () => {
      let push!: (error: unknown, data?: unknown) => void;
      function Live() {
        const swr = useSWRSubscription('ws', (_k, { next }) => {
          push = (e, d) => next(e as Error | null, d);
          return () => {};
        });
        return <p data-testid="user">{show(swr)}</p>;
      }
      const { cache } = setup(<Live />);
      act(() => push(null, { n: 1 }));
      await ready();
      let forced!: ReturnType<typeof forceShadowed>;
      act(
        () =>
          void (forced = forceShadowed(cache(), '$sub$ws', {
            data: undefined,
            error: new Error('forced'),
            isLoading: false,
            isValidating: false
          }))
      );
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced');
      act(() => push(null, { n: 2 }));
      await act(async () => push(null, { n: 3 }));
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced');
      act(() => forced.restore());
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":3}');
    });

    it('useSWRSubscription: an error message while forced comes back on restore', async () => {
      let push!: (error: unknown, data?: unknown) => void;
      function Live() {
        const swr = useSWRSubscription('ws2', (_k, { next }) => {
          push = (e, d) => next(e as Error | null, d);
          return () => {};
        });
        return <p data-testid="user">{show(swr)}</p>;
      }
      const { cache } = setup(<Live />);
      act(() => push(null, { n: 1 }));
      await ready();
      let forced!: ReturnType<typeof forceShadowed>;
      act(
        () =>
          void (forced = forceShadowed(cache(), '$sub$ws2', {
            data: undefined,
            error: new Error('forced'),
            isLoading: false,
            isValidating: false
          }))
      );
      act(() => push(new Error('socket closed')));
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced');
      act(() => forced.restore());
      expect(screen.getByTestId('user')).toHaveTextContent('error:socket closed+data:{"n":1}');
    });

    it("the app's mutate(key, data, false) while forced shows after restore", async () => {
      const { cache } = setup(<User fetcher={async () => ({ n: 1 })} />);
      await ready();
      let forced!: ReturnType<typeof forceShadowed>;
      act(() => void (forced = forceShadowed(cache(), KEY, FORCED_LOADING)));
      await act(() => mutateOf(cache())(KEY, { n: 9 }, false));
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      act(() => forced.restore());
      expect(screen.getByTestId('user')).toHaveTextContent('data:{"n":9}');
    });

    it('overlap: A rejecting while forced shows on restore, as SWR would have shown it', async () => {
      let finishA!: () => void;
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockImplementationOnce(
          () => new Promise((_, reject) => (finishA = () => reject(new Error('A failed'))))
        )
        .mockResolvedValueOnce({ n: 2 });
      const { cache } = setup(<User fetcher={fetcher} />, { shouldRetryOnError: false });
      await ready();
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(cache().get(KEY)?.isValidating).toBe(true));
      await act(() => mutateOf(cache())(KEY));
      await ready('data:{"n":2}');
      let forced!: ReturnType<typeof forceShadowed>;
      act(() => void (forced = forceShadowed(cache(), KEY, FORCED_LOADING)));
      await act(async () => finishA());
      await tick();
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      act(() => forced.restore());
      expect(screen.getByTestId('user')).toHaveTextContent('error:A failed+data:{"n":2}');
      expect(cache().get(KEY)?.isValidating).toBe(false);
    });

    it('blind spot: a write that sets a field to its forced value is missed', async () => {
      const fetcher = vi
        .fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ n: 1 })
        .mockRejectedValueOnce(new Error('old error'));
      const { cache } = setup(<User fetcher={fetcher} />, { shouldRetryOnError: false });
      await ready();
      await tick(5);
      act(() => void window.dispatchEvent(new Event('focus')));
      await ready('error:old error+data:{"n":1}');
      let forced!: ReturnType<typeof forceShadowed>;
      act(() => void (forced = forceShadowed(cache(), KEY, FORCED_LOADING)));
      // mutate writes { data, error: undefined }; forced loading already has
      // error: undefined, so the shadow can't see the error being cleared.
      await act(() => mutateOf(cache())(KEY, { n: 9 }, false));
      act(() => forced.restore());
      expect(screen.getByTestId('user')).toHaveTextContent('error:old error+data:{"n":9}');
    });
  });

  describe('hook options and other hooks', () => {
    it('a second hook mounting on a forced-loading key refetches unless locked', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      function App({ second }: { second: boolean }) {
        return (
          <>
            <User fetcher={fetcher} />
            {second && <User fetcher={fetcher} />}
          </>
        );
      }
      const holder: { cache?: Cache } = {};
      function Grab() {
        holder.cache = useSWRConfig().cache;
        return null;
      }
      const wrap = (second: boolean) => (
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <Grab />
          <App second={second} />
        </SWRConfig>
      );
      const view = render(wrap(false));
      await ready();

      act(() => forceLoading(holder.cache!, KEY));
      view.rerender(wrap(true));
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        screen.getAllByTestId('user').forEach((el) => expect(el).toHaveTextContent('data:'))
      );
    });

    it('a second hook mounting on a locked forced-loading key stays loading', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const holder: { cache?: Cache } = {};
      function Grab() {
        holder.cache = useSWRConfig().cache;
        return null;
      }
      const wrap = (second: boolean) => (
        <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
          <Grab />
          <User fetcher={fetcher} />
          {second && <User fetcher={fetcher} />}
        </SWRConfig>
      );
      const view = render(wrap(false));
      await ready();
      const unlock = lock(holder.cache!, KEY);
      act(() => forceLoading(holder.cache!, KEY));
      view.rerender(wrap(true));
      await tick(30);
      expect(fetcher).toHaveBeenCalledTimes(1);
      screen.getAllByTestId('user').forEach((el) => expect(el).toHaveTextContent('loading'));
      unlock();
    });

    it('keepPreviousData: forced loading shows loading, but data keeps the previous value', async () => {
      function Laggy() {
        const swr = useSWR(KEY, async () => ({ n: 1 }), { keepPreviousData: true });
        return <p data-testid="user">{`${String(swr.isLoading)}|${JSON.stringify(swr.data)}`}</p>;
      }
      const { cache } = setup(<Laggy />);
      await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('false|{"n":1}'));
      act(() => forceLoading(cache(), KEY));
      expect(screen.getByTestId('user')).toHaveTextContent('true|{"n":1}');
    });

    it('suspense: forced loading with a lock shows the Suspense fallback; restore shows content', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = await setupSuspense(
        <Suspense fallback={<p data-testid="fallback">fallback</p>}>
          <User fetcher={fetcher} config={{ suspense: true }} />
        </Suspense>
      );
      await ready();
      const before = snapshot(cache(), KEY);
      const unlock = lock(cache(), KEY);
      await act(async () => forceLoading(cache(), KEY));
      await waitFor(() => expect(screen.getByTestId('fallback')).toBeInTheDocument());
      await tick(30);
      expect(fetcher).toHaveBeenCalledTimes(1);
      await act(async () => {
        unlock();
        restore(cache(), KEY, before);
      });
      await ready();
    });

    it('suspense: forced loading without a lock refetches during render', async () => {
      const fetcher = vi.fn(async () => ({ n: 1 }));
      const { cache } = await setupSuspense(
        <Suspense fallback={<p data-testid="fallback">fallback</p>}>
          <User fetcher={fetcher} config={{ suspense: true }} />
        </Suspense>
      );
      await ready();
      await act(async () => forceLoading(cache(), KEY));
      await ready();
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('suspense: forced error reaches the error boundary only when data is cleared', async () => {
      class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
        state: { error?: Error } = {};
        static getDerivedStateFromError(error: Error) {
          return { error };
        }
        render() {
          return this.state.error ? (
            <p data-testid="boundary">{this.state.error.message}</p>
          ) : (
            this.props.children
          );
        }
      }
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { cache } = await setupSuspense(
        <Boundary>
          <Suspense fallback={null}>
            <User fetcher={async () => ({ n: 1 })} config={{ suspense: true }} />
          </Suspense>
        </Boundary>
      );
      await ready();
      await act(async () => forceError(cache(), KEY, new Error('kept')));
      expect(screen.queryByTestId('boundary')).toBeNull();
      expect(screen.getByTestId('user')).toHaveTextContent('error:kept+data:{"n":1}');
      const unlock = lock(cache(), KEY);
      await act(async () => forceError(cache(), KEY, new Error('cleared'), { keepData: false }));
      await waitFor(() => expect(screen.getByTestId('boundary')).toHaveTextContent('cleared'));
      unlock();
    });

    it('useSWRInfinite: forcing the $inf$ key drives the hook', async () => {
      function Feed() {
        const swr = useSWRInfinite(
          (i) => `/api/feed?page=${i}`,
          async () => ({ n: 1 })
        );
        return <p data-testid="user">{show(swr)}</p>;
      }
      const { cache } = setup(<Feed />);
      await ready('data:[{"n":1}]');
      const infKey = [...cache().keys()].find((k) => k.startsWith('$inf$'))!;
      const before = snapshot(cache(), infKey);
      const unlock = lock(cache(), infKey);
      act(() => forceLoading(cache(), infKey));
      expect(screen.getByTestId('user')).toHaveTextContent('loading');
      act(() => forceError(cache(), infKey, new Error('forced'), { keepData: false }));
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced');
      act(() => {
        unlock();
        restore(cache(), infKey, before);
      });
      await ready('data:[{"n":1}]');
    });

    it('useSWRSubscription: forced error shows until the next message clears it', async () => {
      let push!: (data: unknown) => void;
      function Live() {
        const swr = useSWRSubscription('ws', (_k, { next }) => {
          push = (d) => next(null, d);
          return () => {};
        });
        return <p data-testid="user">{show(swr)}</p>;
      }
      const { cache } = setup(<Live />);
      act(() => push({ n: 1 }));
      await ready();
      act(() => forceError(cache(), '$sub$ws', new Error('forced')));
      expect(screen.getByTestId('user')).toHaveTextContent('error:forced');
      act(() => push({ n: 2 }));
      await ready('data:{"n":2}');
    });
  });
});
