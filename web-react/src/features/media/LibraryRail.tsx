import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MEDIA_TYPES, type MediaFolder, type MediaOverview, type MediaTypeCounts } from '@/api/media';
import { UiIcon } from '@/components/icons/UiIcon';
import { ErrorNotice } from '@/components/ui/Notice';
import { formatNumber } from '@/lib/format';
import { messageForMediaLoadError } from '@/lib/messages';
import type { LoadState } from './hooks';
import { searchFromFilters, UNCATEGORIZED, type MediaFilters } from './mediaFilters';
import { MediaTypeIcon } from './MediaThumb';
import { UploadMenu } from './UploadMenu';

/** The rail's own words for the kinds: "Others" is sound, so it says so. */
const typeLabels: Record<string, string> = { other: 'Audio & Others' };

/**
 * The column beside the files: Upload and New Folder, then the library to move around in (All Media, the folders, each kind of file). Every
 * entry is a link to the same page with that choice in the address. Making a folder needs medialibrary.create and deleting one
 * medialibrary.delete; the buttons are drawn only for those who hold them. Trash is listed switched off: a deleted file is gone for good.
 */
export function LibraryRail({
  state,
  filters,
  counts,
  canCreate,
  canDelete,
  onUpload,
  onCreateFolder,
  onDeleteFolder,
  onRetry,
}: {
  state: LoadState<MediaOverview>;
  filters: MediaFilters;
  counts: MediaTypeCounts | null;
  canCreate: boolean;
  canDelete: boolean;
  onUpload: () => void;
  onCreateFolder: () => void;
  onDeleteFolder: (folder: MediaFolder) => void;
  onRetry: () => void;
}) {
  const [foldersOpen, setFoldersOpen] = useState(true);
  const overview = state.status === 'ready' ? state.data : state.status === 'loading' ? state.previous : null;
  const to = (change: Partial<MediaFilters>) => ({ search: searchFromFilters({ ...filters, ...change, page: 1 }).toString() });

  const entry = (icon: ReactNode, label: string, count: number | null | undefined, change: Partial<MediaFilters>, current: boolean) => (
    <Link className="media-nav-link" to={to(change)} aria-current={current ? 'page' : undefined}>
      {icon}
      <span className="media-nav-name">{label}</span>
      {/* A space between the two, for the name a screen reader reads; the layout ignores it. */}
      {count === null || count === undefined ? null : (
        <>
          {' '}
          <span className="media-nav-count">{formatNumber(count)}</span>
        </>
      )}
    </Link>
  );

  return (
    <aside className="media-rail" aria-label="Library">
      {canCreate ? (
        <div className="media-rail-actions">
          <UploadMenu onUploadFiles={onUpload} />
          <button className="button" type="button" onClick={onCreateFolder}>
            <UiIcon name="folderPlus" />
            New Folder
          </button>
        </div>
      ) : null}

      {state.status === 'error' ? (
        <ErrorNotice message={messageForMediaLoadError(state.error, 'The folders')}>
          <button className="button" type="button" onClick={onRetry}>
            Try again
          </button>
        </ErrorNotice>
      ) : null}

      <nav aria-label="Browse media">
        <ul className="media-nav">
          <li>{entry(<UiIcon name="grid" />, 'All Media', overview?.allCount, { type: '', folder: '' }, filters.type === '' && filters.folder === '')}</li>

          <li className="media-nav-folders">
            <button className="media-nav-link media-nav-toggle" type="button" aria-expanded={foldersOpen} onClick={() => setFoldersOpen((open) => !open)}>
              <UiIcon name="folder" />
              <span className="media-nav-name">Folders</span>
              <UiIcon name="chevron" />
            </button>
            {foldersOpen && overview ? (
              <ul className="media-nav media-nav-sub" aria-label="Folders">
                <li>
                  {entry(<UiIcon name="folder" />, 'Uncategorized', overview.uncategorizedCount, { folder: UNCATEGORIZED }, filters.folder === UNCATEGORIZED)}
                </li>
                {overview.folders.map((folder) => (
                  <li key={folder.id} className="media-nav-folder">
                    {entry(<UiIcon name="folder" />, folder.name, folder.assetCount, { folder: folder.id }, filters.folder === folder.id)}
                    {canDelete ? (
                      <button className="media-folder-delete" type="button" aria-label={`Delete folder ${folder.name}`} onClick={() => onDeleteFolder(folder)}>
                        <UiIcon name="close" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {foldersOpen && !overview && state.status === 'loading' ? (
              <p className="muted" role="status">
                Loading folders…
              </p>
            ) : null}
          </li>

          {MEDIA_TYPES.map((type) => (
            <li key={type.value}>
              {entry(<MediaTypeIcon type={type.value} />, typeLabels[type.value] ?? type.label, counts?.[type.value], { type: type.value }, filters.type === type.value)}
            </li>
          ))}

          <li>
            <button className="media-nav-link" type="button" disabled>
              <UiIcon name="trash" />
              <span className="media-nav-name">Trash</span> <span className="menu-soon">Soon</span>
            </button>
          </li>
        </ul>
      </nav>
    </aside>
  );
}
