---
'swr-devtools-react': minor
---

The panel can switch between several SWR caches. Add `<SWRDevtoolsCache name="…" />` inside each `<SWRConfig provider>` you want to inspect, and a cache switcher appears in the panel's header, starting on the devtools' own nearest cache. SWR has no way to list its caches, so a provider without `<SWRDevtoolsCache />` isn't listed. A cache stays listed while its `<SWRDevtoolsCache />` is mounted, and a key forced into a loading or error state stays forced when you switch away. Like the devtools, `<SWRDevtoolsCache />` does nothing in production builds; import it from `swr-devtools-react/production` to keep it on.
