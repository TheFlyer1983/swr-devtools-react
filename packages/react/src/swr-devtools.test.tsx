import { act, fireEvent, render } from '@testing-library/react';
import { SWRConfig, type Cache } from 'swr';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_HEIGHT, DEFAULT_WIDTH, STORAGE_KEY, THEME_STORAGE_KEY } from './storage.ts';
import { MIN_SIZE, SWRDevtools, type SWRDevtoolsProps } from './swr-devtools.tsx';

function renderDevtools(props: SWRDevtoolsProps = {}) {
  const cache: Cache = new Map([['/api/user', { data: 'Ada' }]]);
  return render(
    <SWRConfig value={{ provider: () => cache }}>
      <SWRDevtools {...props} />
    </SWRConfig>
  );
}

/** Finds an element in the devtools' shadow root, which `screen` can't reach. */
function find(selector: string): HTMLElement | null {
  return (
    document
      .querySelector('[data-swr-devtools]')
      ?.shadowRoot?.querySelector<HTMLElement>(selector) ?? null
  );
}

function get(selector: string): HTMLElement {
  const element = find(selector);
  if (!element) throw new Error(`Nothing matches ${selector}`);
  return element;
}

function click(selector: string) {
  act(() => get(selector).click());
}

function saved(): unknown {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('<SWRDevtools />', () => {
  it('starts closed, with a toggle in the bottom-right corner', () => {
    renderDevtools();

    expect(get('.toggle')).toHaveAttribute('data-position', 'bottom-right');
    expect(get('.toggle')).toHaveAccessibleName('Open SWR Devtools');
    expect(find('.panel')).toBeNull();
  });

  it('follows the system theme until the user picks one, and remembers it', () => {
    const { unmount } = renderDevtools({ initialIsOpen: true });
    expect(get('.theme')).toHaveAttribute('data-theme', 'system');
    expect(get('select[aria-label="Theme"]')).toHaveValue('system');

    fireEvent.change(get('select[aria-label="Theme"]'), { target: { value: 'dark' } });

    expect(get('.theme')).toHaveAttribute('data-theme', 'dark');
    unmount();
    renderDevtools();
    // The closed toggle uses it too.
    expect(get('.theme')).toHaveAttribute('data-theme', 'dark');
    expect(get('.theme')).toContainElement(get('.toggle'));
  });

  it('uses the theme prop instead of a picker, over a saved choice', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    renderDevtools({ initialIsOpen: true, theme: 'light' });

    expect(get('.theme')).toHaveAttribute('data-theme', 'light');
    expect(find('select[aria-label="Theme"]')).toBeNull();
  });

  it('opens a panel docked at the bottom, and closes it again', () => {
    renderDevtools();

    click('.toggle');

    expect(find('.toggle')).toBeNull();
    expect(get('.panel')).toHaveAttribute('data-position', 'bottom');
    expect(get('.panel').style.height).toBe(`${DEFAULT_HEIGHT}px`);
    expect(get('.panel-content')).toHaveTextContent('/api/user');

    click('[aria-label="Close SWR Devtools"]');

    expect(find('.panel')).toBeNull();
    expect(document.querySelector('[data-swr-devtools]')?.shadowRoot?.activeElement).toBe(
      get('.toggle')
    );
  });

  describe('keyboard shortcut', () => {
    const shortcut = { key: 'k', altKey: true };

    it('is opt-in and matches the specified key and exact modifiers', () => {
      const { unmount } = renderDevtools();
      fireEvent.keyDown(window, { key: 'k', altKey: true });
      expect(find('.panel')).toBeNull();
      unmount();
      renderDevtools({ shortcut });
      fireEvent.keyDown(window, { key: 'k' });
      fireEvent.keyDown(window, { key: 'k', altKey: true, ctrlKey: true });
      fireEvent.keyDown(window, { key: 'q', altKey: true });
      expect(find('.panel')).toBeNull();
      expect(fireEvent.keyDown(window, { key: 'K', altKey: true })).toBe(false);
      expect(find('.panel')).not.toBeNull();
      expect(saved()).toMatchObject({ isOpen: true });
      fireEvent.keyDown(window, { key: 'k', altKey: true, repeat: true });
      expect(find('.panel')).not.toBeNull();
      fireEvent.keyDown(window, { key: 'k', altKey: true });
      expect(find('.panel')).toBeNull();
      expect(saved()).toMatchObject({ isOpen: false });
    });

    it('ignores input, textarea, select, editable descendants and composition', () => {
      renderDevtools({ shortcut });
      const editor = document.createElement('div');
      editor.innerHTML =
        '<input><textarea></textarea><select><option>Example</option></select><div contenteditable="true"><span>edit</span></div>';
      document.body.append(editor);
      try {
        for (const tag of ['input', 'textarea', 'select', 'span']) {
          expect(fireEvent.keyDown(editor.querySelector(tag)!, { key: 'k', altKey: true })).toBe(
            true
          );
        }
        fireEvent.keyDown(window, { key: 'k', altKey: true, isComposing: true });
        expect(find('.panel')).toBeNull();
      } finally {
        editor.remove();
      }
    });

    it('honors nested false and reenabled editability and inherits invalid attributes', () => {
      renderDevtools({ shortcut });
      const editor = document.createElement('div');
      editor.innerHTML = `
        <div contenteditable="true">
          <div contenteditable="invalid"><span id="invalid">edit</span></div>
          <div contenteditable="false"><span id="noneditable">plain</span>
            <div contenteditable="plaintext-only"><span id="reenabled">edit</span></div>
          </div>
        </div>`;
      document.body.append(editor);
      try {
        for (const id of ['invalid', 'reenabled']) {
          expect(
            fireEvent.keyDown(editor.querySelector('#' + id)!, { key: 'k', altKey: true })
          ).toBe(true);
        }
        expect(find('.panel')).toBeNull();
        expect(
          fireEvent.keyDown(editor.querySelector('#noneditable')!, { key: 'k', altKey: true })
        ).toBe(false);
        expect(find('.panel')).not.toBeNull();
      } finally {
        editor.remove();
      }
    });

    it('only hides the button when a shortcut exists and still opens and closes', () => {
      const { unmount } = renderDevtools({ hideToggleButton: true });
      expect(find('.toggle')).not.toBeNull();
      unmount();
      renderDevtools({ shortcut, hideToggleButton: true });
      expect(find('.toggle')).toBeNull();
      fireEvent.keyDown(window, { key: 'k', altKey: true });
      expect(find('.panel')).not.toBeNull();
      const field = get('input');
      fireEvent.keyDown(field, { key: 'k', altKey: true, composed: true });
      expect(find('.panel')).not.toBeNull();
      click('[aria-label="Close SWR Devtools"]');
      expect(find('.panel')).toBeNull();
      expect(find('.toggle')).toBeNull();
    });

    it('focuses the panel on shortcut from the visible toggle, but preserves external focus', () => {
      renderDevtools({ shortcut });
      const prior = document.createElement('button');
      document.body.append(prior);
      try {
        const button = get('.toggle');
        button.focus();
        fireEvent.keyDown(button, { key: 'k', altKey: true, composed: true });
        const close = get('[aria-label="Close SWR Devtools"]');
        expect(document.querySelector('[data-swr-devtools]')?.shadowRoot?.activeElement).toBe(
          close
        );
        fireEvent.keyDown(close, { key: 'k', altKey: true, composed: true });
        expect(document.querySelector('[data-swr-devtools]')?.shadowRoot?.activeElement).toBe(
          get('.toggle')
        );
        prior.focus();
        fireEvent.keyDown(prior, { key: 'k', altKey: true });
        expect(find('.panel')).not.toBeNull();
        expect(document.activeElement).toBe(prior);
      } finally {
        prior.remove();
      }
    });

    it('focuses the hidden-toggle panel and restores the previous external focus on close', () => {
      renderDevtools({ shortcut, hideToggleButton: true });
      const prior = document.createElement('button');
      document.body.append(prior);
      try {
        prior.focus();
        fireEvent.keyDown(prior, { key: 'k', altKey: true });
        const close = get('[aria-label="Close SWR Devtools"]');
        expect(document.querySelector('[data-swr-devtools]')?.shadowRoot?.activeElement).toBe(
          close
        );
        fireEvent.keyDown(close, { key: 'k', altKey: true, composed: true });
        expect(find('.panel')).toBeNull();
        expect(document.activeElement).toBe(prior);

        fireEvent.keyDown(prior, { key: 'k', altKey: true });
        click('[aria-label="Close SWR Devtools"]');
        expect(document.activeElement).toBe(prior);
      } finally {
        prior.remove();
      }
    });

    it('uses changed props once, removes the shortcut, and cleans up on unmount', () => {
      const { rerender, unmount } = renderDevtools({ shortcut, hideToggleButton: true });
      const keyDown = (key: string) => fireEvent.keyDown(window, { key, altKey: true });
      rerender(<SWRDevtools shortcut={{ key: 'j', altKey: true }} hideToggleButton />);
      expect(keyDown('k')).toBe(true);
      expect(keyDown('j')).toBe(false);
      expect(find('.panel')).not.toBeNull();
      keyDown('j');
      expect(find('.panel')).toBeNull();
      rerender(<SWRDevtools hideToggleButton />);
      expect(find('.toggle')).not.toBeNull();
      expect(keyDown('j')).toBe(true);
      rerender(<SWRDevtools shortcut={{ key: 'j', altKey: true }} />);
      unmount();
      expect(keyDown('j')).toBe(true);
    });

    it('does not consume an already handled shortcut', () => {
      renderDevtools({ shortcut });
      const event = new KeyboardEvent('keydown', { key: 'k', altKey: true, cancelable: true });
      event.preventDefault();
      window.dispatchEvent(event);
      expect(find('.panel')).toBeNull();
    });
  });

  it('opens straight away with initialIsOpen', () => {
    renderDevtools({ initialIsOpen: true });

    expect(find('.panel')).not.toBeNull();
  });

  it('puts the toggle in the chosen corner and docks the panel on the right', () => {
    renderDevtools({ buttonPosition: 'top-left', position: 'right' });
    expect(get('.toggle')).toHaveAttribute('data-position', 'top-left');

    click('.toggle');

    expect(get('.panel')).toHaveAttribute('data-position', 'right');
    expect(get('.panel').style.width).toBe(`${DEFAULT_WIDTH}px`);
  });

  describe('ages', () => {
    // SWR doesn't record when data changed, so the devtools time changes
    // themselves. They watch from mount, not only while the panel is open.
    it('are right when the panel first opens', () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      renderDevtools();

      now.mockReturnValue(1_060_000);
      click('.toggle');

      expect(get('.panel-content')).toHaveTextContent('1m ago');
    });

    it("don't reset when the panel is closed and reopened", () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
      renderDevtools({ initialIsOpen: true });
      click('[aria-label="Close SWR Devtools"]');

      now.mockReturnValue(1_060_000);
      click('.toggle');

      expect(get('.panel-content')).toHaveTextContent('1m ago');
    });
  });

  describe('remembering state', () => {
    it('reopens after a reload once the user has opened it', () => {
      const { unmount } = renderDevtools();
      click('.toggle');
      expect(saved()).toEqual({ isOpen: true, height: DEFAULT_HEIGHT, width: DEFAULT_WIDTH });

      unmount();
      renderDevtools();

      expect(find('.panel')).not.toBeNull();
    });

    it("doesn't save initialIsOpen until the user opens or closes the panel", () => {
      renderDevtools({ initialIsOpen: true });

      expect(saved()).toBeNull();
    });

    it('prefers what the user chose over initialIsOpen', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ isOpen: false }));

      renderDevtools({ initialIsOpen: true });

      expect(find('.panel')).toBeNull();
    });

    it('still works when storage throws', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      renderDevtools();

      click('.toggle');

      expect(find('.panel')).not.toBeNull();
    });
  });

  describe('resizing', () => {
    it('drags the top edge of a bottom panel', () => {
      renderDevtools({ initialIsOpen: true });
      const handle = get('[role="separator"]');

      fireEvent.pointerDown(handle);
      fireEvent.pointerMove(window, { clientY: window.innerHeight - 400 });
      fireEvent.pointerUp(window);
      fireEvent.pointerMove(window, { clientY: window.innerHeight - 500 });

      expect(get('.panel').style.height).toBe('400px');
      expect(saved()).toMatchObject({ height: 400 });
    });

    it('drags the left edge of a right panel', () => {
      renderDevtools({ initialIsOpen: true, position: 'right' });

      fireEvent.pointerDown(get('[role="separator"]'));
      fireEvent.pointerMove(window, { clientX: window.innerWidth - 300 });
      fireEvent.pointerUp(window);

      expect(get('.panel').style.width).toBe('300px');
      expect(saved()).toMatchObject({ width: 300 });
    });

    it('stops dragging when the browser cancels the pointer', () => {
      renderDevtools({ initialIsOpen: true });

      fireEvent.pointerDown(get('[role="separator"]'));
      fireEvent.pointerMove(window, { clientY: window.innerHeight - 400 });
      fireEvent.pointerCancel(window);
      fireEvent.pointerMove(window, { clientY: window.innerHeight - 500 });

      expect(get('.panel').style.height).toBe('400px');
    });

    it('resizes with the arrow keys', () => {
      renderDevtools({ initialIsOpen: true });
      const handle = get('[role="separator"]');
      expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_HEIGHT));

      fireEvent.keyDown(handle, { key: 'ArrowUp' });

      expect(get('.panel').style.height).toBe(`${DEFAULT_HEIGHT + 16}px`);
      expect(get('[role="separator"]')).toHaveAttribute(
        'aria-valuenow',
        String(DEFAULT_HEIGHT + 16)
      );
    });

    it('keeps the panel between the minimum size and the viewport', () => {
      renderDevtools({ initialIsOpen: true });

      fireEvent.pointerDown(get('[role="separator"]'));
      fireEvent.pointerMove(window, { clientY: window.innerHeight - 10 });
      expect(get('.panel').style.height).toBe(`${MIN_SIZE}px`);

      fireEvent.pointerMove(window, { clientY: -500 });
      expect(get('.panel').style.height).toBe(`${window.innerHeight - 40}px`);
      fireEvent.pointerUp(window);
    });
  });
});
