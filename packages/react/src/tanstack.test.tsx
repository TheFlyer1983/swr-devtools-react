import type { TanStackDevtoolsReactPlugin } from '@tanstack/react-devtools';
import { render, within } from '@testing-library/react';
import { SWRConfig, type Cache } from 'swr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { swrDevtoolsPlugin } from './index.ts';
import type { SWRDevtoolsPlugin } from './tanstack-plugin.tsx';

type Entry = './index.ts' | './production.ts' | './tanstack.ts';

// index.ts reads NODE_ENV once, when it's first imported, so each production
// test stubs it and then imports a fresh copy.
async function pluginFrom(entry: Entry, nodeEnv: string): Promise<SWRDevtoolsPlugin> {
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.resetModules();
  const module: { swrDevtoolsPlugin: () => SWRDevtoolsPlugin } = await import(entry);
  return module.swrDevtoolsPlugin();
}

function panel() {
  const root = document
    .querySelector('[data-swr-devtools]')
    ?.shadowRoot?.querySelector<HTMLElement>('.panel-content');
  if (!root) throw new Error('Panel not rendered');
  return within(root);
}

function renderPlugin(plugin: SWRDevtoolsPlugin, cache: Cache, theme: 'light' | 'dark') {
  return render(
    <SWRConfig value={{ provider: () => cache }}>
      {plugin.render(document.createElement('div'), { theme })}
    </SWRConfig>
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('swrDevtoolsPlugin', () => {
  it('fits the plugins prop of <TanStackDevtools />', () => {
    const plugin: TanStackDevtoolsReactPlugin = swrDevtoolsPlugin();
    expect(plugin).toMatchObject({ id: 'swr', name: 'SWR' });
  });

  it('renders the panel for the nearest SWRConfig cache', () => {
    renderPlugin(swrDevtoolsPlugin(), new Map([['/api/user', { data: 'Ada' }]]), 'light');
    expect(panel().getByText('/api/user')).toBeInTheDocument();
  });

  it("uses TanStack's theme and hides the panel's theme picker", () => {
    renderPlugin(swrDevtoolsPlugin(), new Map(), 'dark');
    const root = document.querySelector('[data-swr-devtools]')?.shadowRoot;
    expect(root?.querySelector('.theme')).toHaveAttribute('data-theme', 'dark');
    expect(panel().queryByRole('combobox', { name: 'Theme' })).not.toBeInTheDocument();
  });

  it('is the same plugin from swr-devtools-react/tanstack', async () => {
    const [main, tanstack] = await Promise.all([import('./index.ts'), import('./tanstack.ts')]);
    expect(tanstack.swrDevtoolsPlugin).toBe(main.swrDevtoolsPlugin);
  });

  it.each(['./index.ts', './tanstack.ts'] as const)(
    'renders nothing in production from %s',
    async (entry) => {
      const plugin = await pluginFrom(entry, 'production');
      expect(plugin).toMatchObject({ id: 'swr', name: 'SWR' });
      const { container } = renderPlugin(plugin, new Map(), 'light');
      expect(container).toBeEmptyDOMElement();
      expect(document.querySelector('[data-swr-devtools]')).toBeNull();
    }
  );

  it('renders the panel in production from the production entry', async () => {
    const plugin = await pluginFrom('./production.ts', 'production');
    renderPlugin(plugin, new Map([['/api/user', { data: 'Ada' }]]), 'light');
    expect(panel().getByText('/api/user')).toBeInTheDocument();
  });
});
