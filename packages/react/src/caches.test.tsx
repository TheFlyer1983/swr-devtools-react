import { forceState, getForcedState } from '@swr-devtools-react/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, useState, type ReactNode } from 'react';
import useSWR, { SWRConfig, type Cache } from 'swr';
import { afterEach, describe, expect, it } from 'vitest';
import { SWRDevtoolsCache } from './swr-devtools-cache.tsx';
import { SWRDevtoolsPanel } from './swr-devtools-panel.tsx';
import { SWRDevtools } from './swr-devtools.tsx';

// Inspecting more than one SWR cache (issue #25).

function Provider({ cache, children }: { cache: Cache; children: ReactNode }) {
  return <SWRConfig value={{ provider: () => cache, dedupingInterval: 0 }}>{children}</SWRConfig>;
}

function appCache(): Cache {
  return new Map([['/api/app', { data: 'app' }]]);
}

function widgetCache(): Cache {
  return new Map([['/api/widget', { data: 'widget' }]]);
}

/** The panel renders in a shadow root, which `screen` queries don't reach. */
function panel() {
  const root = document
    .querySelector('[data-swr-devtools]')
    ?.shadowRoot?.querySelector<HTMLElement>('.panel-content');
  if (!root) throw new Error('Panel not rendered');
  return within(root);
}

function switcher(): HTMLSelectElement {
  const select = panel().getByRole('combobox', { name: 'Cache' });
  if (!(select instanceof HTMLSelectElement)) throw new Error('Not a select');
  return select;
}

function choices(): string[] {
  return [...switcher().options].map((option) => option.text);
}

function switchTo(name: string) {
  const option = [...switcher().options].find((entry) => entry.text === name);
  if (!option) throw new Error(`No cache named ${name}`);
  fireEvent.change(switcher(), { target: { value: option.value } });
}

function listedKeys(): string[] {
  return panel()
    .getAllByRole('listitem')
    .map((row) => row.querySelector('.key')?.textContent ?? '');
}

afterEach(() => {
  localStorage.clear();
});

describe('multiple caches', () => {
  it('shows no switcher when there is only one cache', () => {
    render(
      <Provider cache={appCache()}>
        <SWRDevtoolsPanel />
      </Provider>
    );

    expect(panel().queryByRole('combobox', { name: 'Cache' })).not.toBeInTheDocument();
  });

  it('switches to a cache registered in another provider', () => {
    render(
      <Provider cache={appCache()}>
        <SWRDevtoolsPanel />
        <Provider cache={widgetCache()}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </Provider>
    );

    expect(choices()).toEqual(['Nearest', 'Widget']);
    expect(listedKeys()).toEqual(['/api/app']);

    switchTo('Widget');

    expect(switcher()).toHaveDisplayValue('Widget');
    expect(listedKeys()).toEqual(['/api/widget']);
  });

  it('names the nearest cache after its registration, and lists it once', () => {
    render(
      <Provider cache={appCache()}>
        <SWRDevtoolsCache name="App" />
        <SWRDevtoolsCache name="App again" />
        <SWRDevtoolsPanel />
        <Provider cache={widgetCache()}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </Provider>
    );

    expect(choices()).toEqual(['App', 'Widget']);
  });

  it("calls SWR's default cache Global", () => {
    render(
      <>
        <SWRDevtoolsPanel />
        <Provider cache={widgetCache()}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </>
    );

    expect(choices()).toEqual(['Global', 'Widget']);
  });

  it('updates the chosen cache live, and acts on it', async () => {
    const widget = widgetCache();
    render(
      <Provider cache={appCache()}>
        <SWRDevtoolsPanel />
        <Provider cache={widget}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </Provider>
    );
    switchTo('Widget');

    act(() => widget.set('/api/extra', { data: 1 }));
    await waitFor(() => expect(listedKeys()).toEqual(['/api/extra', '/api/widget']));

    fireEvent.click(panel().getByText('/api/extra'));
    fireEvent.click(panel().getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(widget.get('/api/extra')).toBeUndefined());
    expect(listedKeys()).toEqual(['/api/widget']);
  });

  it('closes the key details when switching caches', () => {
    const app: Cache = new Map([['/api/shared', { data: 'app' }]]);
    const widget: Cache = new Map([['/api/shared', { data: 'widget' }]]);
    render(
      <Provider cache={app}>
        <SWRDevtoolsPanel />
        <Provider cache={widget}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </Provider>
    );
    fireEvent.click(panel().getByText('/api/shared'));
    expect(panel().getByRole('region', { name: 'Key details' })).toBeInTheDocument();

    switchTo('Widget');

    expect(panel().queryByRole('region', { name: 'Key details' })).not.toBeInTheDocument();
  });

  it('keeps the key details open when the shown cache is registered or unregistered', () => {
    function App() {
      const [first, setFirst] = useState(false);
      const [second, setSecond] = useState(false);
      return (
        <Provider cache={appCache()}>
          <button onClick={() => setFirst(!first)}>toggle first</button>
          <button onClick={() => setSecond(!second)}>toggle second</button>
          {first && <SWRDevtoolsCache name="App" />}
          {second && <SWRDevtoolsCache name="App again" />}
          <SWRDevtoolsPanel />
          <Provider cache={widgetCache()}>
            <SWRDevtoolsCache name="Widget" />
          </Provider>
        </Provider>
      );
    }
    render(<App />);
    fireEvent.click(panel().getByText('/api/app'));
    const details = () => panel().queryByRole('region', { name: 'Key details' });

    fireEvent.click(screen.getByText('toggle first'));
    fireEvent.click(screen.getByText('toggle second'));
    expect(choices()).toEqual(['App', 'Widget']);
    expect(details()).toBeInTheDocument();

    fireEvent.click(screen.getByText('toggle first'));
    expect(choices()).toEqual(['App again', 'Widget']);
    expect(details()).toBeInTheDocument();
  });

  it('cancels a Clear all confirmation when switching caches', () => {
    render(
      <Provider cache={appCache()}>
        <SWRDevtoolsPanel />
        <Provider cache={widgetCache()}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </Provider>
    );
    fireEvent.click(panel().getByRole('button', { name: 'Clear all' }));
    expect(panel().getByRole('group', { name: 'Confirm Clear all' })).toBeInTheDocument();

    switchTo('Widget');

    expect(panel().queryByRole('group', { name: 'Confirm Clear all' })).not.toBeInTheDocument();
  });

  it("falls back to the nearest cache when the chosen one's provider unmounts", () => {
    function App() {
      const [showWidget, setShowWidget] = useState(true);
      return (
        <Provider cache={appCache()}>
          <button onClick={() => setShowWidget(false)}>hide widget</button>
          <SWRDevtoolsPanel />
          {showWidget && (
            <Provider cache={widgetCache()}>
              <SWRDevtoolsCache name="Widget" />
            </Provider>
          )}
        </Provider>
      );
    }
    render(<App />);
    switchTo('Widget');

    fireEvent.click(screen.getByText('hide widget'));

    expect(panel().queryByRole('combobox', { name: 'Cache' })).not.toBeInTheDocument();
    expect(listedKeys()).toEqual(['/api/app']);
  });

  it('keeps the chosen cache while the floating panel is closed', () => {
    render(
      <Provider cache={appCache()}>
        <SWRDevtools initialIsOpen />
        <Provider cache={widgetCache()}>
          <SWRDevtoolsCache name="Widget" />
        </Provider>
      </Provider>
    );
    switchTo('Widget');

    const root = document.querySelector('[data-swr-devtools]')?.shadowRoot;
    act(() => root?.querySelector<HTMLElement>('[aria-label="Close SWR Devtools"]')?.click());
    act(() => root?.querySelector<HTMLElement>('.toggle')?.click());

    expect(switcher()).toHaveDisplayValue('Widget');
    expect(listedKeys()).toEqual(['/api/widget']);
  });

  it('keeps a key forced after switching away, and restores it when the devtools unmount', async () => {
    const widget: Cache = new Map();
    function Widget() {
      const { data, error } = useSWR('/api/widget', () => Promise.resolve('widget'));
      return <p>{error ? 'widget: error' : `widget: ${data ?? '…'}`}</p>;
    }
    function App() {
      const [showDevtools, setShowDevtools] = useState(true);
      return (
        <Provider cache={appCache()}>
          <button onClick={() => setShowDevtools(false)}>hide devtools</button>
          {showDevtools && <SWRDevtoolsPanel />}
          <Provider cache={widget}>
            <SWRDevtoolsCache name="Widget" />
            <Widget />
          </Provider>
        </Provider>
      );
    }
    render(
      <StrictMode>
        <App />
      </StrictMode>
    );
    expect(await screen.findByText('widget: widget')).toBeInTheDocument();
    switchTo('Widget');
    act(() => {
      forceState(widget, '/api/widget', 'error');
    });
    expect(screen.getByText('widget: error')).toBeInTheDocument();

    switchTo('Nearest');
    expect(getForcedState(widget, '/api/widget')).toBe('error');

    fireEvent.click(screen.getByText('hide devtools'));
    expect(getForcedState(widget, '/api/widget')).toBeUndefined();
    expect(screen.getByText('widget: widget')).toBeInTheDocument();
  });
});
