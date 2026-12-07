import type { TanStackDevtoolsReactPlugin } from '@tanstack/react-devtools';
import { render, within } from '@testing-library/react';
import { SWRConfig, type Cache } from 'swr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { swrDevtoolsPlugin } from './tanstack.tsx';

function panel() {
  const root = document
    .querySelector('[data-swr-devtools]')
    ?.shadowRoot?.querySelector<HTMLElement>('.panel-content');
  if (!root) throw new Error('Panel not rendered');
  return within(root);
}

function renderPlugin(cache: Cache, theme: 'light' | 'dark') {
  const plugin = swrDevtoolsPlugin();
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
    renderPlugin(new Map([['/api/user', { data: 'Ada' }]]), 'light');
    expect(panel().getByText('/api/user')).toBeInTheDocument();
  });

  it("uses TanStack's theme and hides the panel's theme picker", () => {
    renderPlugin(new Map(), 'dark');
    const root = document.querySelector('[data-swr-devtools]')?.shadowRoot;
    expect(root?.querySelector('.theme')).toHaveAttribute('data-theme', 'dark');
    expect(panel().queryByRole('combobox', { name: 'Theme' })).not.toBeInTheDocument();
  });

  it('renders nothing in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.resetModules();
    const { swrDevtoolsPlugin: plugin } = await import('./tanstack.tsx');
    const { container } = render(
      <SWRConfig value={{ provider: () => new Map() }}>
        {plugin().render(document.createElement('div'), { theme: 'light' })}
      </SWRConfig>
    );
    expect(container).toBeEmptyDOMElement();
    expect(document.querySelector('[data-swr-devtools]')).toBeNull();
  });
});
