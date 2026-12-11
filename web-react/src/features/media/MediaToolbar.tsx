import { useEffect, useRef } from 'react';
import { MEDIA_SORTS } from '@/api/media';
import { UiIcon } from '@/components/icons/UiIcon';
import { countLabel } from '@/lib/format';
import type { MediaView } from './mediaFilters';

const searchShortcut = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘K' : 'Ctrl K';

/**
 * The top line above the files: the search box (Ctrl K or ⌘K jumps to it), how many files there are, the grid or list switch and the order.
 */
export function MediaToolbar({
  search,
  onSearch,
  total,
  view,
  sort,
  onView,
  onSort,
  onShowDetails,
}: {
  search: string;
  onSearch: (value: string) => void;
  /** How many files the choices find, or null while it is not known. */
  total: number | null;
  view: MediaView;
  sort: string;
  onView: (view: MediaView) => void;
  onSort: (sort: string) => void;
  /** Brings the details panel back after it was closed; absent when there is no panel to bring back. */
  onShowDetails?: () => void;
}) {
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Not while a dialog is open: the page behind it is inert.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('[role="dialog"]')) {
        event.preventDefault();
        box.current?.focus();
        box.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="media-topbar">
      <div className="search media-search" role="search">
        <span className="search-icon">
          <UiIcon name="search" />
        </span>
        <input
          ref={box}
          type="search"
          name="search"
          aria-label="Search media"
          placeholder="Search files, tags…"
          autoComplete="off"
          maxLength={100}
          value={search}
          onChange={(event) => onSearch(event.target.value)}
        />
        <kbd className="media-shortcut" aria-hidden="true">
          {searchShortcut}
        </kbd>
      </div>

      <div className="media-view-controls">
        {total === null ? null : <p className="media-total">{countLabel(total, 'item')}</p>}
        <div className="media-view-switch" role="group" aria-label="Layout">
          <button className="button button-icon" type="button" aria-pressed={view === 'grid'} aria-label="Grid view" onClick={() => onView('grid')}>
            <UiIcon name="grid" />
          </button>
          <button className="button button-icon" type="button" aria-pressed={view === 'list'} aria-label="List view" onClick={() => onView('list')}>
            <UiIcon name="rows" />
          </button>
        </div>
        <div className="filter">
          <label className="visually-hidden" htmlFor="media-sort">
            Sort by
          </label>
          <select id="media-sort" value={sort} onChange={(event) => onSort(event.target.value)}>
            {MEDIA_SORTS.map((entry) => (
              <option key={entry.value} value={entry.value}>
                Sort: {entry.label}
              </option>
            ))}
          </select>
        </div>
        {onShowDetails ? (
          <button className="button" type="button" onClick={onShowDetails}>
            Details
          </button>
        ) : null}
      </div>
    </div>
  );
}
