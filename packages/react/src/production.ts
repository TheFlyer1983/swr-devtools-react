import { SWRDevtoolsPanel } from './swr-devtools-panel.tsx';
import { createPlugin, type SWRDevtoolsPlugin } from './tanstack-plugin.tsx';

export { SWRDevtools } from './swr-devtools.tsx';
export type { ButtonPosition, PanelShortcut, SWRDevtoolsProps } from './swr-devtools.tsx';
export { SWRDevtoolsCache } from './swr-devtools-cache.tsx';
export type { SWRDevtoolsCacheProps } from './swr-devtools-cache.tsx';
export { SWRDevtoolsPanel } from './swr-devtools-panel.tsx';
export type { SWRDevtoolsPanelProps } from './swr-devtools-panel.tsx';
export type { PanelPosition, Theme } from './storage.ts';
export type { SWRDevtoolsPlugin, TanStackPluginProps } from './tanstack-plugin.tsx';

/**
 * The SWR panel as a TanStack Devtools plugin, in a tab named "SWR". It
 * follows TanStack Devtools' theme. Render `<TanStackDevtools />` inside the
 * app's `<SWRConfig>`: TanStack renders plugins in a portal, so the panel
 * still sees that config's cache.
 */
export function swrDevtoolsPlugin(): SWRDevtoolsPlugin {
  return createPlugin(SWRDevtoolsPanel);
}
