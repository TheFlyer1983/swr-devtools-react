import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement
} from 'react';
import { useDevtoolsCaches } from './caches.ts';
import { Panel } from './panel.tsx';
import { ShadowHost } from './shadow-host.tsx';
import {
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  loadPanelState,
  savePanelState,
  type PanelPosition,
  type PanelState,
  type Theme
} from './storage.ts';
import { ThemeScope, useThemeChoice } from './theme.tsx';

/** Which corner of the viewport the toggle button sits in. */
export type ButtonPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** A KeyboardEvent.key and the exact modifiers for an opt-in shortcut. */
export interface PanelShortcut {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface SWRDevtoolsProps {
  /** Start with the panel open, until the user opens or closes it. Then their choice is remembered. */
  initialIsOpen?: boolean;
  /** Corner for the toggle button. Defaults to `bottom-right`. */
  buttonPosition?: ButtonPosition;
  /** Where the panel docks. Defaults to `bottom`. */
  position?: PanelPosition;
  /** Opt-in shortcut to toggle the panel. No shortcut is registered by default. */
  shortcut?: PanelShortcut;
  /** Hide the floating button only when a shortcut is configured. */
  hideToggleButton?: boolean;
  /**
   * Light or dark colours, for a host app that manages the theme itself. When
   * it's set, the panel hides its own theme picker. Without it, the user
   * picks, starting from `system`, which follows the OS or browser setting.
   */
  theme?: Theme;
}

/** Smallest panel size, in pixels. */
export const MIN_SIZE = 120;
/** Space always left for the app when the panel is at its largest, in pixels. */
const VIEWPORT_GAP = 40;
/** How far one arrow-key press resizes the panel, in pixels. */
const KEY_STEP = 16;

/**
 * A floating button that opens the devtools panel, docked to the bottom or
 * right of the viewport. Place it inside the app's `<SWRConfig>`. Add
 * `<SWRDevtoolsCache />` inside any other `<SWRConfig provider>` to switch
 * to that cache in the panel.
 *
 * Whether it's open, and its size, are remembered in `localStorage`.
 */
export function SWRDevtools({
  initialIsOpen = false,
  buttonPosition = 'bottom-right',
  position = 'bottom',
  shortcut,
  hideToggleButton = false,
  theme
}: SWRDevtoolsProps): ReactElement | null {
  return (
    <ShadowHost>
      <Floating
        initialIsOpen={initialIsOpen}
        buttonPosition={buttonPosition}
        position={position}
        shortcut={shortcut}
        hideToggleButton={hideToggleButton}
        theme={theme}
      />
    </ShadowHost>
  );
}

interface FloatingProps {
  initialIsOpen: boolean;
  buttonPosition: ButtonPosition;
  position: PanelPosition;
  shortcut: PanelShortcut | undefined;
  hideToggleButton: boolean;
  theme: Theme | undefined;
}

function Floating({
  initialIsOpen,
  buttonPosition,
  position,
  shortcut,
  hideToggleButton,
  ...props
}: FloatingProps): ReactElement | null {
  const { theme, onThemeChange } = useThemeChoice(props.theme);
  // Watched here, not in the panel, so ages are right whenever it opens, and
  // the chosen cache is kept while it's closed.
  const caches = useDevtoolsCaches();
  // Safe to read storage here: ShadowHost only renders this on the client,
  // after mount, so there's no server markup to mismatch.
  const [state, setState] = useState<PanelState>(() =>
    loadPanelState({ isOpen: initialIsOpen, height: DEFAULT_HEIGHT, width: DEFAULT_WIDTH })
  );
  // Only save what the user changed, so `initialIsOpen` keeps working until
  // they first open or close the panel.
  const changed = useRef(false);
  useEffect(() => {
    if (changed.current) savePanelState(state);
  }, [state]);

  const update = (patch: Partial<PanelState>) => {
    changed.current = true;
    setState((current) => ({ ...current, ...patch }));
  };

  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const focusToggle = useRef(false);
  const focusPanel = useRef(false);
  const previousFocus = useRef<HTMLElement | null>(null);

  const key = shortcut?.key;
  const buttonHidden = Boolean(hideToggleButton && key);
  const altKey = shortcut?.altKey ?? false;
  const ctrlKey = shortcut?.ctrlKey ?? false;
  const metaKey = shortcut?.metaKey ?? false;
  const shiftKey = shortcut?.shiftKey ?? false;
  useEffect(() => {
    if (!key) return undefined;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.key.toLowerCase() !== key.toLowerCase() ||
        event.altKey !== altKey ||
        event.ctrlKey !== ctrlKey ||
        event.metaKey !== metaKey ||
        event.shiftKey !== shiftKey ||
        isEditableTarget(event)
      )
        return;
      event.preventDefault();
      const focused = activeElement();
      if (!state.isOpen && (buttonHidden || focused === toggle.current)) {
        if (buttonHidden) previousFocus.current = focused;
        focusPanel.current = true;
      } else if (state.isOpen && panel.current?.contains(focused)) {
        focusToggle.current = true;
      }
      changed.current = true;
      setState((current) => ({ ...current, isOpen: !current.isOpen }));
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [key, altKey, ctrlKey, metaKey, shiftKey, state.isOpen, buttonHidden]);

  useEffect(() => {
    if (state.isOpen && focusPanel.current) {
      focusPanel.current = false;
      panel.current?.querySelector<HTMLElement>('[aria-label="Close SWR Devtools"]')?.focus();
    } else if (!state.isOpen && focusToggle.current) {
      focusToggle.current = false;
      if (toggle.current) toggle.current.focus();
      else if (previousFocus.current?.isConnected) previousFocus.current.focus();
      previousFocus.current = null;
    }
  }, [state.isOpen]);

  if (!state.isOpen) {
    if (buttonHidden) return null;
    return (
      <ThemeScope theme={theme}>
        <button
          ref={toggle}
          type="button"
          className="toggle"
          data-position={buttonPosition}
          aria-label="Open SWR Devtools"
          onClick={() => update({ isOpen: true })}
        >
          SWR
        </button>
      </ThemeScope>
    );
  }

  const isBottom = position === 'bottom';
  const size = clampSize(isBottom ? state.height : state.width, isBottom);
  const resize = (next: number) =>
    update(isBottom ? { height: clampSize(next, true) } : { width: clampSize(next, false) });

  return (
    <ThemeScope theme={theme}>
      <aside
        ref={panel}
        className="panel"
        data-position={position}
        aria-label="SWR Devtools"
        style={isBottom ? { height: size } : { width: size }}
      >
        <ResizeHandle isBottom={isBottom} size={size} onResize={resize} />
        <Panel
          caches={caches}
          theme={theme}
          onThemeChange={onThemeChange}
          onClose={() => {
            focusToggle.current = true;
            update({ isOpen: false });
          }}
        />
      </aside>
    </ThemeScope>
  );
}

/** Use the original event path, not the retargeted shadow host. */
function isEditableTarget(event: globalThis.KeyboardEvent): boolean {
  const elements = event
    .composedPath()
    .filter((target): target is Element => target instanceof Element);
  if (elements.some((element) => element.matches('input, textarea, select'))) return true;

  // In a browser, native editability accounts for inherited and explicit false states.
  const target = elements[0];
  if (target instanceof HTMLElement && typeof target.isContentEditable === 'boolean')
    return target.isContentEditable;

  // For DOM implementations without isContentEditable, ignore invalid values
  // and stop at the first valid inherited editing boundary.
  for (const element of elements) {
    const value = element.getAttribute('contenteditable')?.toLowerCase();
    if (value === '' || value === 'true' || value === 'plaintext-only') return true;
    if (value === 'false') return false;
  }
  return false;
}

function activeElement(): HTMLElement | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element instanceof HTMLElement ? element : null;
}

interface ResizeHandleProps {
  isBottom: boolean;
  size: number;
  onResize: (size: number) => void;
}

/** Drag, or focus and use the arrow keys, to resize the panel. */
function ResizeHandle({ isBottom, size, onResize }: ResizeHandleProps): ReactElement {
  // Stops an in-progress drag if the panel unmounts mid-drag.
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  const move = (event: PointerEvent) =>
    onResize(isBottom ? window.innerHeight - event.clientY : window.innerWidth - event.clientX);
  const stop = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    stopDrag.current = null;
  };
  const startDrag = (event: ReactPointerEvent) => {
    event.preventDefault();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    // The browser cancels the pointer for things like palm rejection.
    window.addEventListener('pointercancel', stop);
    stopDrag.current = stop;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const grow = isBottom ? 'ArrowUp' : 'ArrowLeft';
    const shrink = isBottom ? 'ArrowDown' : 'ArrowRight';
    if (event.key !== grow && event.key !== shrink) return;
    event.preventDefault();
    onResize(size + (event.key === grow ? KEY_STEP : -KEY_STEP));
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      className="resize-handle"
      aria-label="Resize SWR Devtools"
      // The separator lies across the panel's edge: horizontal for a bottom
      // dock, vertical for a right one.
      aria-orientation={isBottom ? 'horizontal' : 'vertical'}
      aria-valuemin={MIN_SIZE}
      aria-valuemax={maxSize(isBottom)}
      aria-valuenow={size}
      onPointerDown={startDrag}
      onKeyDown={onKeyDown}
    />
  );
}

function maxSize(isBottom: boolean): number {
  const viewport = isBottom ? window.innerHeight : window.innerWidth;
  return Math.max(MIN_SIZE, viewport - VIEWPORT_GAP);
}

function clampSize(size: number, isBottom: boolean): number {
  return Math.round(Math.min(Math.max(size, MIN_SIZE), maxSize(isBottom)));
}
