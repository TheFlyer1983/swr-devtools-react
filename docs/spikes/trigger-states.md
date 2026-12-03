# Spike: forcing loading and error states

Issue: #22 · Date: 2026-11-27 · SWR 2.5.1, React 19.3

**Question:** can the panel put a key into a loading or error state, so the app's own loading and error UI renders, and can it put the key back afterwards? Do hooks re-render correctly when it does?

**Decision:** yes. Write the forced state through SWR's own setter (`createCacheHelper` from `swr/_internal`), and hold it by parking a request that never settles in SWR's request table for that key. Restore removes the parked request and writes back what SWR would be showing without the panel: a snapshot from before forcing, updated with any real writes made while forced. While a key is forced, the panel's existing `cache.set` wrapper keeps the forced fields on every write to it, so a late response can't end the state. The toggles are disabled while the key is validating. No user setup is needed, and nothing is fetched on force or restore.

The prototypes are 52 Vitest + React Testing Library tests, first in commit `03bf0bc` on this PR and then with review follow-ups in `8a74ba1`, `3b1057b`, `83a7d50`, `8bee081`, `820b465` and `6331c32` (`packages/react/src/spike/trigger-states.test.tsx`), mounting real `useSWR`, `useSWRInfinite` and `useSWRSubscription` hooks. They were removed before merging.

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

So the panel disables both toggles while the key's entry has `isValidating: true`. That fixes the snapshot, and requests are usually short.

**Overlapping requests slip past that check.** Automatic revalidations reuse the request in flight, but `mutate(key)` replaces it: SWR deletes the key's `FETCH` entry and starts request B while the old request A is still running. If B finishes first, it sets `isValidating` to false with A still pending. A test reproduced CodeRabbit's sequence: force at that point, A rejects, and the forced state ends. The snapshot is fine in this case, because it holds B's result, which is what SWR was showing. Only A's late write is a problem.

The panel can't abort A. SWR 2 calls the fetcher with only the key and no `AbortSignal`, and the request belongs to the app. Aborting wouldn't help anyway, since an aborted `fetch` rejects, which is exactly the write that ends the state.

**Guard the forced fields in the `set` wrapper.** The panel already wraps `cache.set` on the app's cache to observe it (see the cache-observation spike). While a key is forced and its `FETCH` entry is still the parked one, that wrapper merges the forced `data`, `error`, `isLoading` and `isValidating` over every write to the key. Other fields, such as the `_k` a mounting hook writes, go through. Hooks read their state back from the cache, so a late write from A changes nothing on screen. Tests confirmed:

- After the overlap, the forced state holds whether A rejects or resolves, and the hook's DOM doesn't change at all when A settles.
- Restore gives back what SWR would be showing without the panel (see Restore). If A resolved while forced, that's B's result. If A rejected, it's A's error with B's data, as SWR would have written it. If A is still pending after restore, it behaves exactly as it would without the panel.
- A second hook mounting while forced shows the forced state, and its `_k` write goes through.

The guard switches itself off when SWR removes or replaces the parked entry, so Revalidate, `unload()` and a paused `mutate(key)` still end the forced state, and their writes pass untouched. Tests confirmed all three.

I also prototyped tracking every request per key and queueing the force until they'd all settled (commit `83a7d50`). It works too, but it needs a waiting state with Cancel in the UI, and it can't see a request that started before the panel was watching. The guard needs neither, so the queue was dropped.

**What still ends it, on purpose:** `mutate(key)` with revalidation. SWR deletes the key's `FETCH` entry before refetching, so the panel's Revalidate button and the app's own `mutate` both end the forced state and fetch fresh data. `unload()` (Clear all) also empties `FETCH`.

Neither settles the parked promise. Any revalidation that was waiting on it waits forever. For `refreshInterval` that's the poll itself, because SWR only schedules the next poll after the current one settles. A test showed polling stopped for good after `mutate(key)` ended a forced loading state, and resumed once the promise was settled.

## Ending a forced state

The panel has to notice when something other than restore ends the state, and clean up. The signal is that `FETCH[key]` is no longer the parked entry. A cache write doesn't always come with it. While SWR is paused, `mutate(key)` deletes the entry and then the revalidation returns early without writing, and a test confirmed no write happened. Polling stayed stopped after unpausing until the promise was settled.

So the panel checks on two triggers: every write to a forced key (from its cache listener), and the 500ms tick it already runs for hook counts. When the parked entry is gone or replaced, it settles the parked promise, removes the guard and drops the "forced" marker. It doesn't touch the `FETCH` entry SWR put there.

It also has to fix what's on screen. A paused `mutate(key)` writes nothing, so the forced fields stay in the cache and the hook keeps showing forced loading until something revalidates. A test reproduced it. So cleanup writes the shadow back, in one of three ways:

- **The key is gone from the cache** (`unload()` cleared it): write nothing, so the key stays removed.
- **A newer request is in `FETCH`** (an unpaused revalidation took over): write only the shadow's `data` and `error`. The newer request owns `isLoading` and `isValidating`, and its own final write replaces the rest.
- **Nothing is in `FETCH`** (the paused case): write all four shadow fields.

Tests confirmed all three. After a paused `mutate`, the hook went from forced loading back to its data. With a newer request in flight, it showed validating with the shadow's data, and when that request rejected, its error with the shadow's data, as SWR would show without the panel.

Writes the panel didn't make can't end the state, because the guard keeps the forced fields. That includes the app's own `mutate(key, data, false)`, which a test confirmed: the key stays forced until the user restores it or revalidates.

## Restore

Before forcing, snapshot the entry's `data`, `error`, `isLoading` and `isValidating`. That snapshot becomes a shadow: what the entry would be without the panel.

While the key is forced, the guard updates the shadow from every write it sees. SWR's setter merges each update into the entry it reads back, which is the guarded one, so the guard never sees the bare update. It compares each written field with what's stored and copies the ones that changed into the shadow. The guard goes in after the panel's own forcing write, so that write doesn't count.

To restore:

1. Remove the parked `FETCH` entry, but only if it's still the one the panel put there, then resolve its promise. Hooks waiting on it see the entry is gone and discard the result.
2. Write the shadow's four fields back through the setter. Write every field explicitly. The setter merges, so a field left out keeps its forced value.

With no writes while forced, the shadow is just the snapshot, and the hook renders its original state, with no fetch. Later focus revalidations fetch normally again. Tests confirmed both, including for Suspense and `useSWRInfinite`.

With writes, restore shows the latest of them. Tests confirmed that the app's own `mutate(key, data, false)` made while forced shows after restore, as does a late rejection from an overlapping request. A subscription comes back with its latest message, or its latest error.

The comparison has one blind spot. A write that sets a field to the value it already has while forced looks like no change. A test reproduced the case that matters: force loading on a key that already has an error, and while it's forced the app writes new data, which also clears the error. Forced loading already has `error: undefined`, so the shadow keeps the old error, and restore shows the old error with the new data. It can't be fixed in the guard. SWR only ever hands `cache.set` the merged entry, so the bare update isn't available anywhere the panel can reach. It needs an existing error and an app write during forcing, so it's an accepted limit, stated in the spec too.

Because forcing waits for `isValidating` to be false, the snapshot never describes a request that's gone.

## Other hooks and options

- **`useSWRInfinite`** reads its state from the `$inf$` key. Forcing that key drives the hook's `isLoading` and `error`, and restore works.
- **`useSWRSubscription`** returns only `data` and `error`, with no loading state. Each message writes to the `$sub$` key and clears the error. With the guard, those writes keep the forced error, and nothing removes the parked entry because there's no fetcher to revalidate, so the forced error holds until restore. Restore shows the latest message, or the latest error. Tests confirmed both.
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

The guard has the same kind of dependency. It lives in the `cache.set` wrapper, and the cache-observation spike falls back to polling when that wrapper can't be installed, for example on a frozen custom cache. Without the wrapper, a late response would end the forced state, so the toggles are hidden whenever the panel is polling.

## Decision

**Force through `createCacheHelper`, hold with a parked `FETCH` entry, guard the forced fields in the `set` wrapper, restore from a shadow of the real writes.**

- **Hooks re-render correctly.** Every forced state and every restore re-rendered the mounted hooks, including Suspense, infinite and subscription hooks.
- **The state holds** until the user restores it or something revalidates the key explicitly.
- **No setup, no fetch.** Nothing hits the network on force or restore.

Notes for the implementation (#23):

- **Put it in `core`**: `forceState(cache, key, 'loading' | 'error') → restore`, idempotent per key, like `observeCache`.
- **Disable both toggles while the key is validating** (`isValidating: true`).
- **Guard the forced fields in `observeCache`'s `set` wrapper** while the key's `FETCH` entry is the parked one. Merge the forced `data`, `error`, `isLoading` and `isValidating` over writes to the key, and let other fields through.
- **Hide both toggles when `observeCache` has fallen back to polling**, because there's no wrapper to hold the guard.
- **Restore forced keys before Edit, Delete or Clear all.**
- **End the forced state cleanly** when something else ends it (see "Ending a forced state"). Check on every write to the key and on the existing 500ms tick. If the parked entry is gone or replaced, settle its promise, remove the guard and drop the marker without touching `FETCH[key]`. Then write the shadow back: nothing if the key is gone, only `data` and `error` if a newer request is in `FETCH`, all four fields otherwise.
- **Keep a shadow in the guard** and restore from it: start from the snapshot, copy in each written field that differs from what's stored, and install the guard after the forcing write.
- **Subscription keys:** offer Trigger error only. Trigger loading means nothing for a hook with no loading state. The forced error holds until restore.
- **Keys with no mounted hook:** disable both toggles, as Revalidate already is. There's nothing on screen to change.
