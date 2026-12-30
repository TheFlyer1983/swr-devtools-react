import type { ReactElement } from 'react';
import * as devtools from './production.ts';
import { createPlugin, type SWRDevtoolsPlugin } from './tanstack-plugin.tsx';

export type { ButtonPosition, PanelShortcut, SWRDevtoolsProps } from './swr-devtools.tsx';
export type { SWRDevtoolsCacheProps } from './swr-devtools-cache.tsx';
export type { SWRDevtoolsPanelProps } from './swr-devtools-panel.tsx';
export type { PanelPosition, Theme } from './storage.ts';
export type { SWRDevtoolsPlugin, TanStackPluginProps } from './tanstack-plugin.tsx';

// Bundlers replace `process.env.NODE_ENV` at build time, so in a production
// build the real components become unreachable and are tree-shaken out. Import
// from `swr-devtools-react/production` to keep them (e.g. on staging).
const isProduction = process.env.NODE_ENV === 'production';

/**
 * A floating button that opens the devtools panel. Renders nothing when
 * `NODE_ENV` is `production`; import from `swr-devtools-react/production` to
 * force it on.
 */
export const SWRDevtools: typeof devtools.SWRDevtools = isProduction
  ? (): ReactElement | null => null
  : devtools.SWRDevtools;

/**
 * The devtools panel on its own, with no floating button. Renders nothing when
 * `NODE_ENV` is `production`; import from `swr-devtools-react/production` to
 * force it on.
 */
export const SWRDevtoolsPanel: typeof devtools.SWRDevtoolsPanel = isProduction
  ? (): ReactElement | null => null
  : devtools.SWRDevtoolsPanel;

/**
 * Adds the nearest `<SWRConfig>`'s cache to the panel's cache switcher.
 * Renders nothing, and does nothing when `NODE_ENV` is `production`; import
 * from `swr-devtools-react/production` to force it on, alongside the
 * devtools from the same entry.
 */
export const SWRDevtoolsCache: typeof devtools.SWRDevtoolsCache = isProduction
  ? (): null => null
  : devtools.SWRDevtoolsCache;

/**
 * The SWR panel as a TanStack Devtools plugin, in a tab named "SWR". It
 * follows TanStack Devtools' theme. Render `<TanStackDevtools />` inside the
 * app's `<SWRConfig>`: TanStack renders plugins in a portal, so the panel
 * still sees that config's cache.
 *
 * The plugin's tab renders nothing when `NODE_ENV` is `production`; import
 * from `swr-devtools-react/production` to force it on.
 */
export function swrDevtoolsPlugin(): SWRDevtoolsPlugin {
  return createPlugin(SWRDevtoolsPanel);
}
