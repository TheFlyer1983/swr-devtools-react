import { createCacheActions, getForcedState, type CacheActions } from '@swr-devtools-react/core';
import { act, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import useSWR, { SWRConfig, useSWRConfig, type Cache } from 'swr';
import useSWRSubscription, { type SWRSubscriptionOptions } from 'swr/subscription';
import { describe, expect, it } from 'vitest';

// Forcing loading and error states with real hooks (issue #23). The behaviour
// follows docs/spikes/trigger-states.md.

const KEY = '/api/user';

function Wrapper({ cache, children }: { cache: Cache; children: ReactNode }) {
  return (
    <SWRConfig
      value={{
        provider: () => cache,
        dedupingInterval: 0,
        focusThrottleInterval: 0,
        shouldRetryOnError: false
      }}
    >
      {children}
    </SWRConfig>
  );
}

function Show({ fetcher, name = 'user' }: { fetcher: () => Promise<string>; name?: string }) {
  const { data, error, isLoading } = useSWR(KEY, fetcher);
  if (isLoading) return <p>{name}: loading</p>;
  if (error instanceof Error) return <p>{`${name}: error ${error.message} / ${data ?? 'none'}`}</p>;
  return <p>{`${name}: ${data ?? 'none'}`}</p>;
}

function counter() {
  let calls = 0;
  const fetcher = () => Promise.resolve(`v${++calls}`);
  return { fetcher, calls: () => calls };
}

function deferred() {
  let resolve: (value: string) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let actions: CacheActions | undefined;
function GrabActions() {
  const config = useSWRConfig();
  actions ??= createCacheActions(config);
  return null;
}

function current(): CacheActions {
  if (!actions) throw new Error('Actions not ready');
  return actions;
}

function renderWith(...nodes: ReactNode[]) {
  actions = undefined;
  const cache: Cache = new Map();
  const result = render(
    <Wrapper cache={cache}>
      {nodes}
      <GrabActions />
    </Wrapper>
  );
  return { cache, ...result };
}

const focus = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'));
  });

describe('forcing states with mounted hooks', () => {
  it('forced loading renders the loading UI, and restore brings the data back without a fetch', async () => {
    const user = counter();
    renderWith(<Show key="u" fetcher={user.fetcher} />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();

    act(() => {
      expect(current().force(KEY, 'loading')).toBe(true);
    });
    expect(screen.getByText('user: loading')).toBeInTheDocument();

    act(() => current().restore(KEY));
    expect(screen.getByText('user: v1')).toBeInTheDocument();
    expect(user.calls()).toBe(1);
  });

  it('forced error renders the error UI with no data', async () => {
    const user = counter();
    renderWith(<Show key="u" fetcher={user.fetcher} />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();

    act(() => {
      current().force(KEY, 'error');
    });

    expect(screen.getByText(/^user: error .* \/ none$/)).toBeInTheDocument();
    act(() => current().restore(KEY));
    expect(screen.getByText('user: v1')).toBeInTheDocument();
  });

  it('holds through focus revalidation and a second hook mounting, then fetches again after restore', async () => {
    const user = counter();
    function Later() {
      const [shown, setShown] = useState(false);
      return shown ? (
        <Show fetcher={user.fetcher} name="second" />
      ) : (
        <button onClick={() => setShown(true)}>mount</button>
      );
    }
    renderWith(<Show key="u" fetcher={user.fetcher} />, <Later key="l" />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();

    act(() => {
      current().force(KEY, 'loading');
    });
    await focus();
    await act(async () => screen.getByRole('button', { name: 'mount' }).click());

    expect(screen.getByText('user: loading')).toBeInTheDocument();
    expect(screen.getByText('second: loading')).toBeInTheDocument();
    expect(user.calls()).toBe(1);

    act(() => current().restore(KEY));
    expect(screen.getByText('second: v1')).toBeInTheDocument();
    await focus();
    expect(await screen.findByText('user: v2')).toBeInTheDocument();
  });

  // CodeRabbit's sequence: request A pending, mutate(key) starts B, B finishes,
  // the key is forced, then A rejects.
  it('holds when an overlapping request rejects, and restores what SWR would show', async () => {
    const a = deferred();
    const b = deferred();
    const requests = [a, b];
    const fetcher = () => requests.shift()?.promise ?? Promise.resolve('extra');
    const { cache } = renderWith(<Show key="u" fetcher={fetcher} />);
    expect(screen.getByText('user: loading')).toBeInTheDocument();

    let revalidating: Promise<void> | undefined;
    act(() => {
      revalidating = current().revalidate(KEY);
    });
    await act(async () => {
      b.resolve('from B');
      await revalidating;
    });
    expect(screen.getByText('user: from B')).toBeInTheDocument();
    expect(cache.get(KEY)?.isValidating).toBe(false);

    act(() => {
      expect(current().force(KEY, 'error')).toBe(true);
    });
    const forced = screen.getByText(/^user: error/).textContent;
    await act(async () => a.reject(new Error('from A')));

    expect(screen.getByText(/^user: error/).textContent).toBe(forced);
    expect(getForcedState(cache, KEY)).toBe('error');

    act(() => current().restore(KEY));
    expect(screen.getByText('user: error from A / from B')).toBeInTheDocument();
  });

  it('keeps the forced state over the app’s own mutate without revalidation, and shows it after restore', async () => {
    const user = counter();
    function Write() {
      const { mutate } = useSWRConfig();
      return <button onClick={() => void mutate(KEY, 'local', false)}>write</button>;
    }
    renderWith(<Show key="u" fetcher={user.fetcher} />, <Write key="w" />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();
    act(() => {
      current().force(KEY, 'loading');
    });

    await act(async () => screen.getByRole('button', { name: 'write' }).click());
    expect(screen.getByText('user: loading')).toBeInTheDocument();

    act(() => current().restore(KEY));
    expect(screen.getByText('user: local')).toBeInTheDocument();
  });

  it('ends when the key is revalidated, showing fresh data', async () => {
    const user = counter();
    const { cache } = renderWith(<Show key="u" fetcher={user.fetcher} />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();
    act(() => {
      current().force(KEY, 'error');
    });

    await act(() => current().revalidate(KEY));

    expect(await screen.findByText('user: v2')).toBeInTheDocument();
    expect(getForcedState(cache, KEY)).toBeUndefined();
  });

  it('restores before editing, so the hook leaves its loading UI', async () => {
    const user = counter();
    renderWith(<Show key="u" fetcher={user.fetcher} />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();
    act(() => {
      current().force(KEY, 'loading');
    });

    await act(() => current().setData(KEY, 'edited'));

    expect(screen.getByText('user: edited')).toBeInTheDocument();
  });

  it('restores before deleting, so a hook mounting later still fetches', async () => {
    const user = counter();
    function Toggle() {
      const [shown, setShown] = useState(true);
      return (
        <>
          <button onClick={() => setShown((value) => !value)}>toggle</button>
          {shown && <Show fetcher={user.fetcher} />}
        </>
      );
    }
    renderWith(<Toggle key="t" />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();
    act(() => {
      current().force(KEY, 'loading');
    });

    await act(() => current().remove(KEY));
    await act(async () => screen.getByRole('button', { name: 'toggle' }).click());
    await act(async () => screen.getByRole('button', { name: 'toggle' }).click());

    expect(await screen.findByText('user: v2')).toBeInTheDocument();
  });

  it('restores before Clear all', async () => {
    const user = counter();
    const { cache } = renderWith(<Show key="u" fetcher={user.fetcher} />);
    expect(await screen.findByText('user: v1')).toBeInTheDocument();
    act(() => {
      current().force(KEY, 'loading');
    });

    await act(() => current().clearAll());

    expect(getForcedState(cache, KEY)).toBeUndefined();
    expect(cache.get(KEY)).toBeUndefined();
    await focus();
    expect(await screen.findByText('user: v2')).toBeInTheDocument();
  });

  describe('with useSWRSubscription', () => {
    function Feed({ onSubscribe }: { onSubscribe: (next: (data: string) => void) => void }) {
      const { data, error } = useSWRSubscription(
        '/api/feed',
        (_key: string, { next }: SWRSubscriptionOptions<string, Error>) => {
          onSubscribe((value) => next(undefined, value));
          return () => {};
        }
      );
      if (error instanceof Error) return <p>feed: error</p>;
      return <p>feed: {data ?? 'none'}</p>;
    }

    it('keeps a forced error through new messages, and restore shows the latest', async () => {
      let send: (data: string) => void = () => {};
      renderWith(
        <Feed
          key="f"
          onSubscribe={(next) => {
            send = next;
          }}
        />
      );
      act(() => send('m1'));
      expect(screen.getByText('feed: m1')).toBeInTheDocument();

      act(() => {
        expect(current().force('$sub$/api/feed', 'error')).toBe(true);
      });
      expect(screen.getByText('feed: error')).toBeInTheDocument();
      act(() => send('m2'));
      expect(screen.getByText('feed: error')).toBeInTheDocument();

      act(() => current().restore('$sub$/api/feed'));
      expect(screen.getByText('feed: m2')).toBeInTheDocument();
    });
  });
});
