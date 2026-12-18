---
'swr-devtools-react': patch
---

The TanStack guide now explains installing the plugin from TanStack Devtools' Marketplace, and removing it. The Marketplace needs `@tanstack/devtools-vite` and `eventBusConfig={{ connectToServerBus: true }}` on `<TanStackDevtools>`, and it has no uninstall. The package itself is unchanged.
