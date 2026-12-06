---
'swr-devtools-react': minor
---

A key's details have Trigger loading and Trigger error toggles. They put the key into that state, so the app renders its own loading or error UI, without fetching, and hold it through focus, reconnect, polling and new hooks mounting until you press Restore. Restore brings back what SWR would be showing without the panel, including anything written while the key was forced. The toggles are disabled while the key has a request in flight and for keys no hook uses, subscription keys only get Trigger error, and they're hidden in polling mode.
