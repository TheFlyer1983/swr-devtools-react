---
'swr-devtools-react': patch
---

`swrDevtoolsPlugin` and its `SWRDevtoolsPlugin` type are now exported from `swr-devtools-react`, so the package can be listed in TanStack Devtools' Marketplace. The Marketplace imports plugins from the package name, and 0.3.0 only exported the plugin from `swr-devtools-react/tanstack`. Like the other exports, the main entry's plugin renders nothing in production builds. `swr-devtools-react/production` exports one that always renders, for staging. `swr-devtools-react/tanstack` still works and gives you the same plugin as the main entry.
