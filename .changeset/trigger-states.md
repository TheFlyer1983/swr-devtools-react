---
'swr-devtools-react': minor
---

A key's details have Trigger loading and Trigger error toggles. They put the key into that state, so the app renders its own loading or error UI, without fetching. The state holds through focus, reconnect, polling and new hooks mounting. It ends when you press Restore, when the key is revalidated (the panel's Revalidate or the app's `mutate(key)`), or when the key leaves the cache. Edit, Delete and Clear all restore the key first, and unmounting the devtools restores every forced key.

Restore brings back what SWR would be showing without the panel, including writes made while the key was forced. One limit: a write that sets a field to its forced value can be missed, for example clearing an old error while loading is forced, so restore shows the old error.

The toggles are disabled while the key is validating and for keys no hook uses. Subscription keys only get Trigger error, and the toggles are hidden in polling mode.
