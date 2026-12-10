// The same plugin as the main entry's. TanStack Devtools' Marketplace imports
// plugins from the package name alone, so the main entry has to export it too.
export { swrDevtoolsPlugin } from './index.ts';
export type { SWRDevtoolsPlugin, TanStackPluginProps } from './tanstack-plugin.tsx';
