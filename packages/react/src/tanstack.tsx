import type { ReactElement } from 'react';
import { SWRDevtoolsPanel } from './index.ts';

/**
 * What TanStack Devtools passes a plugin's `render`. Declared here rather
 * than imported, so the package doesn't depend on `@tanstack/react-devtools`.
 */
export interface TanStackPluginProps {
  theme: 'light' | 'dark';
}

/** A plugin for the `plugins` prop of `<TanStackDevtools />`. */
export interface SWRDevtoolsPlugin {
  id: string;
  name: string;
  render: (el: HTMLElement, props: TanStackPluginProps) => ReactElement;
}

/**
 * The SWR panel as a TanStack Devtools plugin, in a tab named "SWR". It
 * follows TanStack Devtools' theme. Render `<TanStackDevtools />` inside the
 * app's `<SWRConfig>`: TanStack renders plugins in a portal, so the panel
 * still sees that config's cache.
 *
 * Like the main entry, the panel renders nothing when `NODE_ENV` is
 * `production`.
 */
export function swrDevtoolsPlugin(): SWRDevtoolsPlugin {
  return {
    id: 'swr',
    name: 'SWR',
    render: (_el, { theme }) => <SWRDevtoolsPanel theme={theme} />
  };
}
