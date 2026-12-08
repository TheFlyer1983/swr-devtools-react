import { filterEntries, sortEntries, type SortBy } from '@swr-devtools-react/core';
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';
import type { DevtoolsCaches } from './caches.ts';
import { KeyDetail } from './key-detail.tsx';
import { KeyList } from './key-list.tsx';
import { THEMES, type Theme } from './storage.ts';

export interface PanelProps {
  /** From `useDevtoolsCaches()`. A switcher shows when there's more than one cache. */
  caches: DevtoolsCaches;
  /** Shows a close button in the header. The floating panel passes it. */
  onClose?: () => void;
  theme?: Theme;
  /** Shows a theme picker in the header. Left out when the host app sets the theme. */
  onThemeChange?: (theme: Theme) => void;
}

const SORT_OPTIONS: { value: SortBy; name: string }[] = [
  { value: 'key', name: 'Key' },
  { value: 'status', name: 'Status' },
  { value: 'updated', name: 'Last updated' }
];

const THEME_NAMES: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/**
 * The panel's content: a header, a filter and sort bar, the key list and,
 * once a key is selected, its details.
 */
export function Panel({
  caches,
  onClose,
  theme = 'system',
  onThemeChange
}: PanelProps): ReactElement {
  const { view, choices, selectedId, select } = caches;
  const { entries, mode, actions, canForce } = view;
  // Sorting by key by default keeps rows still while keys revalidate.
  const [sortBy, setSortBy] = useState<SortBy>('key');
  const [query, setQuery] = useState('');
  const visible = useMemo(
    () => sortEntries(filterEntries(entries, query), sortBy),
    [entries, query, sortBy]
  );
  const isFiltered = query.trim() !== '';
  // Looked up in every entry, not only the visible ones, so filtering the
  // list doesn't close the details. A deleted key's details close; they come
  // back if the key does.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  // Another cache's key with the same name is a different entry, so switching
  // caches closes the details.
  const [shownCacheId, setShownCacheId] = useState(selectedId);
  if (shownCacheId !== selectedId) {
    setShownCacheId(selectedId);
    setSelectedKey(null);
  }
  const selected = entries.find((entry) => entry.key === selectedKey);
  const sortId = useId();

  return (
    <div className="panel-content">
      <header className="header">
        <span className="title">SWR Devtools</span>
        {choices.length > 1 && (
          <select
            className="cache-select"
            aria-label="Cache"
            value={selectedId}
            onChange={(event) => select(event.target.value)}
          >
            {choices.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        <span className="mode">
          {isFiltered ? `${visible.length} of ${entries.length}` : entries.length} keys ({mode})
        </span>
        <span className="header-actions">
          {onThemeChange && (
            <select
              aria-label="Theme"
              value={theme}
              onChange={(event) => {
                const next = THEMES.find((option) => option === event.target.value);
                if (next) onThemeChange(next);
              }}
            >
              {THEMES.map((option) => (
                <option key={option} value={option}>
                  {THEME_NAMES[option]}
                </option>
              ))}
            </select>
          )}
          {/* Keyed so a confirmation started on one cache can't clear another. */}
          <ClearAll key={selectedId} onConfirm={() => void actions.clearAll()} />
          {onClose && (
            <button type="button" aria-label="Close SWR Devtools" onClick={onClose}>
              Close
            </button>
          )}
        </span>
      </header>
      <div className="toolbar">
        <input
          type="search"
          className="search"
          placeholder="Filter keys"
          aria-label="Filter keys"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="sort-label" htmlFor={sortId}>
          Sort by
        </label>
        <select
          id={sortId}
          className="sort"
          value={sortBy}
          onChange={(event) => {
            const option = SORT_OPTIONS.find(({ value }) => value === event.target.value);
            if (option) setSortBy(option.value);
          }}
        >
          {SORT_OPTIONS.map(({ value, name }) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className="main">
        <div className="split" data-detail={selected ? '' : undefined}>
          <div className="body">
            {entries.length === 0 ? (
              <p className="empty">No keys in the cache yet.</p>
            ) : visible.length === 0 ? (
              <p className="empty">No keys match “{query.trim()}”.</p>
            ) : (
              <KeyList
                entries={visible}
                selectedKey={selected ? selected.key : null}
                onSelect={setSelectedKey}
              />
            )}
          </div>
          {selected && (
            // Keyed so a different key's tree starts collapsed again.
            <KeyDetail
              key={selected.key}
              entry={selected}
              actions={actions}
              canForce={canForce}
              onClose={() => setSelectedKey(null)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Clear all, behind a confirmation in the header. The panel's own, rather
 * than `window.confirm`, which blocks the page and can be switched off.
 */
function ClearAll({ onConfirm }: { onConfirm: () => void }): ReactElement {
  const [confirming, setConfirming] = useState(false);
  const clearRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Only move focus after the user acts, not when the panel first renders.
  const hasActed = useRef(false);

  useEffect(() => {
    if (!hasActed.current) return;
    // Cancel is the safe default, and focus returns to Clear all afterwards.
    (confirming ? cancelRef : clearRef).current?.focus();
  }, [confirming]);

  const setAndFocus = (next: boolean) => {
    hasActed.current = true;
    setConfirming(next);
  };

  if (!confirming) {
    return (
      <button type="button" ref={clearRef} onClick={() => setAndFocus(true)}>
        Clear all
      </button>
    );
  }

  return (
    <span
      className="confirm"
      role="group"
      aria-label="Confirm Clear all"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setAndFocus(false);
      }}
    >
      <span className="confirm-text">Clear every key?</span>
      <button
        type="button"
        className="danger"
        onClick={() => {
          onConfirm();
          setAndFocus(false);
        }}
      >
        Clear
      </button>
      <button type="button" ref={cancelRef} onClick={() => setAndFocus(false)}>
        Cancel
      </button>
    </span>
  );
}
