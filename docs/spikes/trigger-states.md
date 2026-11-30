# Spike: forcing loading and error states

Issue: #22 · Date: 2026-11-27 · SWR 2.5.1, React 19.3

**Question:** can the panel put a key into a loading or error state, so the app's own loading and error UI renders, and can it put the key back afterwards? Do hooks re-render correctly when it does?

**Decision:** yes. Write the forced state through SWR's own setter (`createCacheHelper` from `swr/_internal`), and hold it by parking a request that never settles in SWR's request table for that key. Restore writes back a snapshot of the entry and removes the parked request. The panel tracks every request SWR starts for a key, and a force requested while any of them is pending waits until they've all settled. No user setup is needed, and nothing is fetched on force or restore.

The prototypes are 36 Vitest + React Testing Library tests, first in commit `03bf0bc` on this PR and then with review follow-ups in `8a74ba1`, `3b1057b` and `83a7d50` (`packages/react/src/spike/trigger-states.test.tsx`), mounting real `useSWR`, `useSWRInfinite` and `useSWRSubscription` hooks. They were removed before merging.

## Why the public API isn't enough

Read from `swr/dist/config-context-*.mjs` and `use-swr-*.mjs`:

- **`mutate` can only write `data`.** It never writes `error`, `isLoading` or `isValidating`. With a rejected promise it throws, and the cache keeps no error. A test confirms the hook keeps showing its data.
- **`cache.set` doesn't re-render hooks.** That was already known from the cache-observation spike, and a test confirms it here for `isLoading`. Hooks only hear about writes that go through SWR's internal setter.
- **`createCacheHelper(cache, key)` returns that setter**, bound to one key. It merges the given fields into the entry and notifies the key's hooks. It's a named export of `swr/_internal`, the same entry point `readHookCounts` uses, so no tuple index is needed for writing.

## What the hook does with each forced state

| Forced entry                                                          | What `useSWR` returns                                                                           |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Loading: `data`, `error` cleared, `isLoading`, `isValidating` true    | `isLoading: true`, no data. The app's loading UI renders.                                       |
| Error: `error` set, `data` cleared, `isLoading`, `isValidating` false | `error` set, no data. The app's error UI renders.                                               |
| Error, keeping `data`                                                 | `error` and the old data together, as after a failed revalidation in SWR. Works, but see below. |

Every forced write re-rendered the hook in the same `act()`, for all mounted hooks on the key. Forcing bypasses the fetcher, so `onError`, `onErrorRetry` and `onLoadingSlow` don't fire. A test waited for retries with `errorRetryInterval: 5` and saw none.

Forced error clears `data`. Keeping it is closer to a failed refetch, but two things break. A Suspense hook only throws to the error boundary when there's no data, so it would keep rendering the old content. And apps that branch on `data` before `error` would never show their error UI. Clearing it reproduces a failed first load, which is the state error UIs are written for.

Clearing cached `data` doesn't clear `fallbackData`. A hook with `fallbackData` returns the fallback as `data` in both forced states. With Suspense, it renders the fallback alongside the forced error and doesn't throw to the error boundary. Tests confirmed both. The panel can't change a hook's options, so this is a known limit, like `keepPreviousData` below.

## What ends a forced state

Writing the state is not enough on its own. Without a hold, SWR refetches the key and overwrites the forced state on any of these:

- a focus or visibility change (switching tabs and back), after `focusThrottleInterval`
- going back online
- `refreshInterval` polling (for loading; polling already pauses while a key has an error)
- another hook for the key mounting, because a key with no data revalidates on mount
- a Suspense hook rendering, because it revalidates during render when there's no data

Tests reproduced the focus and mount cases, and the Suspense one. A forced state that ends when you click back into the tab isn't usable.

**The hold.** SWR's state for each cache has a request table (`FETCH`, the third item) mapping a key to its in-flight request and a timestamp. Every automatic revalidation above is deduped: if the key has an entry, the hook awaits that request instead of fetching. Parking a promise that never settles there makes all of them wait. Tests confirmed it for focus, reconnect, `refreshInterval`, a second hook mounting and a Suspense hook, with no extra fetcher calls. A Suspense hook shows its fallback for forced loading, and its error boundary for forced error.

**Not while a request is in flight.** Forcing a key mid-request causes three problems, all reproduced in tests:

- If the interrupted request resolves, SWR discards the result, because the parked entry has a newer timestamp. That part is fine.
- If it rejects, SWR's error path writes the real error and clears `isLoading` and `isValidating` without comparing timestamps, so the forced state ends. Its cleanup only deletes a `FETCH` entry with its own timestamp, so the parked entry stays behind and blocks every automatic revalidation of the key.
- The snapshot has `isValidating: true`, and maybe `isLoading: true`, for a request that no longer counts. Restoring it shows validating or loading with nothing in flight. Re-running the request on restore doesn't fix that reliably either, because `mutate(key)` does nothing while SWR is paused.

Each can be patched, but the patches keep growing. It's simpler not to get there, and not force a key while it has a request in flight.

**`isValidating` isn't enough to tell.** Requests for one key can overlap. Automatic revalidations reuse the request in flight, but `mutate(key)` replaces it: SWR deletes the key's `FETCH` entry and starts a new request B while the old request A is still running. If B finishes first, it sets `isValidating` to false with A still pending. A test reproduced CodeRabbit's sequence: force at that point, A rejects, and the forced state ends.

The panel can't abort A. SWR 2 calls the fetcher with only the key and no `AbortSignal`, and the request belongs to the app. Aborting wouldn't help anyway, since an aborted `fetch` rejects, which is exactly the write that ends the state.

**Track the requests and queue the force.** SWR writes `isValidating: true` to the cache and then, synchronously, puts the request in `FETCH`. So in a microtask after each write to the key, the panel reads `FETCH[key]` and, if it's an entry it hasn't seen, adds its promise to a pending set and removes it when it settles. A test confirmed A stays tracked after B replaces it.

When the user asks to force a key:

- Nothing pending: force at once.
- Something pending: mark the key as waiting, and force as soon as the pending set is empty. The panel shows the key as waiting, with Cancel, because a hung request would otherwise keep it waiting forever.

The order of the promise handlers makes this safe. SWR awaits A from the moment A starts, and the panel attaches its handler later, so when A settles SWR's write runs first and the panel's force lands on top of it. Tests confirmed the queued force holds after A rejects and after A resolves, that later focus revalidations don't end it, and that with `refreshInterval` the force lands before the next poll starts, since SWR only schedules a poll on a timer after the previous one settles. Cancel leaves the key untouched.

The one gap is a request that started before the panel was watching and was replaced before the 500ms tick saw it. The panel can't know about it.

**What still ends it, on purpose:** `mutate(key)` with revalidation. SWR deletes the key's `FETCH` entry before refetching, so the panel's Revalidate button and the app's own `mutate` both end the forced state and fetch fresh data. `unload()` (Clear all) also empties `FETCH`.

Neither settles the parked promise. Any revalidation that was waiting on it waits forever. For `refreshInterval` that's the poll itself, because SWR only schedules the next poll after the current one settles. A test showed polling stopped for good after `mutate(key)` ended a forced loading state, and resumed once the promise was settled.

## Ending a forced state

The panel has to notice when something other than restore ends the state, and clean up. The signal is that `FETCH[key]` is no longer the parked entry. A cache write doesn't always come with it. While SWR is paused, `mutate(key)` deletes the entry and then the revalidation returns early without writing, and a test confirmed no write happened. Polling stayed stopped after unpausing until the promise was settled.

So the panel checks on two triggers: every write to a forced key (from its cache listener), and the 500ms tick it already runs for hook counts. When the parked entry is gone or replaced, it settles the parked promise and drops the "forced" marker. It doesn't touch the entry SWR put there.

Writes the panel didn't make that change the forced fields would also end the state, but with no tracked request pending at force time, the only remaining source is the app writing to the key directly, such as `mutate(key, data, false)`. Treat that the same way: settle, remove the parked entry if it's still there, and drop the marker.

## Restore

Before forcing, snapshot the entry's `data`, `error`, `isLoading` and `isValidating`. To restore:

1. Remove the parked `FETCH` entry, but only if it's still the one the panel put there, then resolve its promise. Hooks waiting on it see the entry is gone and discard the result.
2. Write all four fields back through the setter. Write every field explicitly. The setter merges, so a field left out keeps its forced value.

The hook renders its original state, with no fetch. Later focus revalidations fetch normally again. Tests confirmed both, including for Suspense and `useSWRInfinite`. Because forcing waits for every tracked request to settle, the snapshot never describes a request that's gone.

## Other hooks and options

- **`useSWRInfinite`** reads its state from the `$inf$` key. Forcing that key drives the hook's `isLoading` and `error`, and restore works.
- **`useSWRSubscription`** returns only `data` and `error`, with no loading state. A forced error shows until the next message, because each message clears the error. There's no fetcher, so the hold does nothing for these keys.
- **`keepPreviousData`**: forced loading shows `isLoading: true`, but `data` stays the previous value. SWR keeps that copy inside the hook, the same as for Delete.
- **`fallbackData`**: the hook shows the fallback as data in both forced states, and a Suspense hook doesn't throw the forced error (see above).
- **Forcing doesn't touch the app's error object shape.** The panel writes a plain `Error`. App code that reads custom fields such as `error.status` sees `undefined`.

## Existing panel actions on a forced key

Two of them leave the key broken if they run while it's forced:

- **Edit data** calls `mutate(key, data, { revalidate: false })`, which writes `data` and clears `error` but leaves `isLoading: true`. The hook stays on its loading UI.
- **Delete** (and Clear all on SWR before 2.5) also calls `mutate` without revalidating, which leaves the parked `FETCH` entry. When a hook for the key mounts again, it waits on that request forever and never fetches.

Both were reproduced. Clear all on SWR before 2.5 removes keys one by one with the same `mutate` call, and for a force-loaded key that write can leave every forced field unchanged, so the end-of-state checks above wouldn't notice it. The fix is simple: restore forced keys before Edit, Delete or Clear all, on every SWR version.

## SWR versions

The package supports `swr@^2.0.0`. In the published 2.0.0, 2.1.0, 2.2.0, 2.3.0, 2.4.0 and 2.5.1 builds:

- `swr/_internal` exports `createCacheHelper`.
- The per-cache state starts `[EVENT_REVALIDATORS, MUTATION, FETCH, ...]`.
- Revalidation dedupes on `FETCH[key]` and discards a result when `FETCH[key][1] !== startAt`.

`FETCH` is still an undocumented tuple index. As with hook counts, `core` should check its shape (an array whose third item is a plain object) and hide the toggles if it doesn't match, rather than force a state it can't hold.

## Decision

**Force through `createCacheHelper`, hold with a parked `FETCH` entry, restore from a snapshot.**

- **Hooks re-render correctly.** Every forced state and every restore re-rendered the mounted hooks, including Suspense, infinite and subscription hooks.
- **The state holds** until the user restores it or something revalidates the key explicitly.
- **No setup, no fetch.** Nothing hits the network on force or restore.

Notes for the implementation (#23):

- **Put it in `core`**: `forceState(cache, key, 'loading' | 'error') → restore`, idempotent per key, like `observeCache`.
- **Track each key's requests and queue the force**: read `FETCH[key]` in a microtask after each write, keep a pending set per key, and force once it's empty. Show the key as waiting, with Cancel. Don't track the panel's own parked entry.
- **Restore forced keys before Edit, Delete or Clear all.**
- **End the forced state cleanly** when something else ends it (see "Ending a forced state"). Check on every write to the key and on the existing 500ms tick. If the parked entry is gone or replaced, settle its promise and drop the marker without touching `FETCH[key]`. If the app wrote the forced fields itself, also remove the parked entry if it's still there.
- **Subscription keys:** offer Trigger error only. Trigger loading means nothing for a hook with no loading state.
- **Keys with no mounted hook:** disable both toggles, as Revalidate already is. There's nothing on screen to change.
