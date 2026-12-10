import type { ComponentType, ReactElement } from 'react';
import type { SWRDevtoolsPanelProps } from './swr-devtools-panel.tsx';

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
 * The plugin, rendering `Panel` in its tab. Each entry passes its own
 * `<SWRDevtoolsPanel />`, so the plugin has that entry's production behaviour.
 */
export function createPlugin(Panel: ComponentType<SWRDevtoolsPanelProps>): SWRDevtoolsPlugin {
  return {
    id: 'swr',
    name: 'SWR',
    render: (_el, { theme }) => <Panel theme={theme} />
  };
}
