---
'swr-devtools-react': minor
---

A key's details have Trigger loading and Trigger error toggles. They put the key into that state without fetching, so hooks using it return loading or an error and the app's own loading or error UI renders. There are limits (see Known limits): a hook with `fallbackData` shows the fallback in both states, so with Suspense it doesn't throw the forced error, and a hook with `keepPreviousData` keeps its previous data while loading is forced. The state holds through focus, reconnect, polling and new hooks mounting. It ends when you press Restore, when the key is revalidated (the panel's Revalidate or the app's `mutate(key)`), or when the key leaves the cache. Edit, Delete and Clear all restore the key first, and unmounting the devtools restores every forced key (with several devtools on one cache, once the last of them unmounts).

Restore brings back the key's state from before forcing, updated with writes made while it was forced, such as a subscription message or the app's `mutate(key, data, false)`. It doesn't fetch, and revalidations skipped while the key was forced, such as on focus, don't run, so the key can show older data until its next fetch. A write that sets a field to its forced value can be missed, for example clearing an old error while loading is forced, so restore shows the old error.

The toggles are disabled while the key is validating and for keys no hook uses. Subscription keys only get Trigger error, and the toggles are hidden in polling mode.
