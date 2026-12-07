---
'swr-devtools-react': minor
---

The panel can be added to TanStack Devtools as a plugin. Import `swrDevtoolsPlugin` from `swr-devtools-react/tanstack` and pass `swrDevtoolsPlugin()` to `<TanStackDevtools plugins>`, rendered inside your `<SWRConfig>`. It adds an SWR tab that follows TanStack Devtools' theme. Like the main entry, the panel renders nothing in production builds. The package doesn't depend on `@tanstack/react-devtools`; install it in your app to use the plugin.
