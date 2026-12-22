# swr-devtools-react

## 0.3.2

### Patch Changes

- f26428f: The TanStack guide now explains installing the plugin from TanStack Devtools' Marketplace, and removing it. The Marketplace needs `@tanstack/devtools-vite` and `eventBusConfig={{ connectToServerBus: true }}` on `<TanStackDevtools>`, and it has no uninstall. The package itself is unchanged.

## 0.3.1

### Patch Changes

- 9d901d6: `swrDevtoolsPlugin` and its `SWRDevtoolsPlugin` type are now exported from `swr-devtools-react`, so the package can be listed in TanStack Devtools' Marketplace. The Marketplace imports plugins from the package name, and 0.3.0 only exported the plugin from `swr-devtools-react/tanstack`. Like the other exports, the main entry's plugin renders nothing in production builds. `swr-devtools-react/production` exports one that always renders, for staging. `swr-devtools-react/tanstack` still works and gives you the same plugin as the main entry.

## 0.3.0

### Minor Changes

- 8a00e5a: The panel can switch between several SWR caches. Add `<SWRDevtoolsCache name="…" />` inside each `<SWRConfig provider>` you want to inspect, and a cache switcher appears in the panel's header, starting on the devtools' own nearest cache. SWR has no way to list its caches, so a provider without `<SWRDevtoolsCache />` isn't listed. A cache stays listed while its `<SWRDevtoolsCache />` is mounted, and a key forced into a loading or error state stays forced when you switch away. Like the devtools, `<SWRDevtoolsCache />` does nothing in production builds; import it from `swr-devtools-react/production` to keep it on.
- b3e5361: The panel can be added to TanStack Devtools as a plugin. Import `swrDevtoolsPlugin` from `swr-devtools-react/tanstack` and pass `swrDevtoolsPlugin()` to `<TanStackDevtools plugins>`, rendered inside your `<SWRConfig>`. It adds an SWR tab that follows TanStack Devtools' theme. Like the main entry, the panel renders nothing in production builds. The package doesn't depend on `@tanstack/react-devtools`; install it in your app to use the plugin.
- 2869167: A key's details have Trigger loading and Trigger error toggles. They put the key into that state without fetching, so hooks using it return loading or an error and the app's own loading or error UI renders. There are limits (see Known limits): a hook with `fallbackData` shows the fallback in both states, so with Suspense it doesn't throw the forced error, and a hook with `keepPreviousData` keeps its previous data while loading is forced. The state holds through focus, reconnect, polling and new hooks mounting. It ends when you press Restore, when the key is revalidated (the panel's Revalidate or the app's `mutate(key)`), or when the key leaves the cache. Edit, Delete and Clear all restore the key first, and unmounting the devtools restores every forced key (with several devtools on one cache, once the last of them unmounts).

  Restore brings back the key's state from before forcing, updated with writes made while it was forced, such as a subscription message or the app's `mutate(key, data, false)`. It doesn't fetch, and revalidations skipped while the key was forced, such as on focus, don't run, so the key can show older data until its next fetch. A write that sets a field to its forced value can be missed, for example clearing an old error while loading is forced, so restore shows the old error.

  The toggles are disabled while the key is validating and for keys no hook uses. Subscription keys only get Trigger error, and the toggles are hidden in polling mode.

## 0.2.0

### Minor Changes

- 06d1ba4: The npm page now links to the docs site at https://swr-devtools-react.theflyer1983.dev, and the README links to it too.
- 8a5ce20: The panel shows how many mounted hooks use each key, in the list and the key's details. Keys no hook uses any more, which SWR keeps in the cache, are marked Unused, and Revalidate is disabled for them, since there's no fetcher to call. That includes `useSWRInfinite`'s page keys. It needs no setup.
- c655a9a: The panel has a dark theme. It follows the system setting until you pick System, Light or Dark in the panel's header, and remembers that choice. Apps and devtools hosts with their own theme setting can pass `theme` to `<SWRDevtools />` or `<SWRDevtoolsPanel />` instead, which hides the picker.

## 0.1.2

### Patch Changes

- ff290e4: Clearer npm description and more keywords, so the package is easier to find in npm search.

## 0.1.1

### Patch Changes

- 2c109f8: Package sites that read the README from the package's folder on GitHub, such as npmx, now find one there that links to the full docs. The published package still includes the full README.

## 0.1.0

### Minor Changes

- f158c04: First release. A floating, resizable panel that lists every key in the SWR cache with its status, and lets you search, sort, inspect, revalidate, edit and delete them. It renders nothing in production builds unless you import `swr-devtools-react/production`.
