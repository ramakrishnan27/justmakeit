import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { mediaFileUrl, type MediaAsset, type MediaFolder, type OrganizeMode } from '@/api/media';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { UiIcon } from '@/components/icons/UiIcon';
import { useMediaQuery } from '@/components/layout/useMediaQuery';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { countLabel } from '@/lib/format';
import { messageForMediaError, messageForMediaLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useDebounced } from '@/lib/uiHooks';
import { useMember } from '@/session/SessionContext';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import type { AssetAction } from './AssetMenu';
import { AssetDialog } from './AssetDialog';
import { AssetPanel } from './AssetPanel';
import { CreateFolderDialog } from './CreateFolderDialog';
import { FolderPickerDialog } from './FolderPickerDialog';
import { useMediaApi, useMediaConfig, useMediaList, useMediaOverview } from './hooks';
import { LibraryRail } from './LibraryRail';
import { filtersFromSearch, isNarrowed, noFilters, searchFromFilters, UNCATEGORIZED, type MediaFilters, type MediaView } from './mediaFilters';
import { MediaFiltersBar } from './MediaFiltersBar';
import { DropTile, MediaGrid, MediaRows } from './MediaItems';
import { MediaToolbar } from './MediaToolbar';
import { SelectionBar } from './SelectionBar';
import { UploadDialog } from './UploadDialog';

type Dialog =
  | { kind: 'upload'; files: File[] }
  | { kind: 'folder' }
  | { kind: 'asset'; asset: MediaAsset }
  | { kind: 'pick'; mode: OrganizeMode; ids: string[] }
  | { kind: 'delete'; assets: MediaAsset[] }
  | { kind: 'deleteFolder'; folder: MediaFolder };

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** Wide enough for the details to stand beside the files; narrower, they open in a dialog. The stylesheet asks for the same width. */
const PANEL_QUERY = '(min-width: 80rem)';

/** One link per file, pressed for the person: the server answers each with a download. */
function download(assets: readonly MediaAsset[]) {
  for (const asset of assets) {
    const link = document.createElement('a');
    link.href = mediaFileUrl(asset.id, { download: true });
    link.download = asset.fileName;
    document.body.append(link);
    link.click();
    link.remove();
  }
}

/**
 * The Media Library: a rail to move around the files of one workspace (folders and kinds), the files as cards or rows narrowed by words
 * or a tag, and the details of the chosen file beside them. Opened only by someone whose access token carries medialibrary.view. Uploading, making folders, moving and copying need
 * medialibrary.create and deleting needs medialibrary.delete; each button is drawn only for those who hold the permission, and the server
 * checks every request again. The choices are in the address, so a reload and the back button keep them.
 */
export default function MediaLibraryPage() {
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const media = useMediaApi();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromSearch(params), [params]);

  const canCreate = useCan({ permission: PERMISSIONS.mediaLibraryCreate });
  const canDelete = useCan({ permission: PERMISSIONS.mediaLibraryDelete });
  const abilities = useMemo(() => ({ canCreate, canDelete }), [canCreate, canDelete]);

  // The library shows one workspace at a time: the one in the address if the organization has it, otherwise its first.
  const { state: workspaceState, reload: reloadWorkspaces } = useWorkspaces();
  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];
  const workspaceId = workspaces.find((workspace) => workspace.id === filters.workspaceId)?.id ?? workspaces[0]?.id ?? '';

  // Where the address and the choices meet: every change is a new address, so Back goes back through what was chosen.
  const change = useCallback(
    (partial: Partial<MediaFilters>, replace = false) => setParams(searchFromFilters({ ...filtersFromSearch(params), ...partial }), { replace }),
    [params, setParams],
  );

  // The search box is typed into at its own pace; the address follows once the typing pauses.
  const [search, setSearch] = useState(filters.q);
  const debounced = useDebounced(search, 300);
  useEffect(() => setSearch(filters.q), [filters.q]);
  useEffect(() => {
    if (debounced.trim() !== filters.q.trim()) {
      change({ q: debounced.trim(), page: 1 }, true);
    }
    // Only when the typing settles: `change` and the filters are read then, not watched.
  }, [debounced]);

  const list = useMediaList(filters, workspaceId);
  const overview = useMediaOverview(workspaceId);
  const config = useMediaConfig();
  const reload = () => {
    list.reload();
    overview.reload();
  };

  const page = list.state.status === 'ready' ? list.state.data : list.state.status === 'loading' ? list.state.previous : null;
  const items = page?.items ?? [];
  const folders = (overview.state.status === 'ready' ? overview.state.data : overview.state.status === 'loading' ? overview.state.previous : null)?.folders ?? [];
  const tags = (overview.state.status === 'ready' ? overview.state.data : overview.state.status === 'loading' ? overview.state.previous : null)?.tags ?? [];

  // What is ticked belongs to the page that is showing. A new page, a new filter or a new workspace starts again.
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  const listKey = `${workspaceId}|${searchFromFilters({ ...filters, view: 'grid', sort: 'newest' }).toString()}`;
  useEffect(() => setSelection(new Set()), [listKey]);
  const selected = items.filter((asset) => selection.has(asset.id));

  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const closeDialog = () => {
    setDialog(null);
    setDialogError(null);
  };
  const toggle = (id: string) =>
    setSelection((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  const toggleAll = () => setSelection(selected.length === items.length ? new Set() : new Set(items.map((asset) => asset.id)));

  function onAction(action: AssetAction, asset: MediaAsset) {
    setDialogError(null);
    if (action === 'open' && wide) {
      setActiveId(asset.id);
      setPanelOpen(true);
    } else if (action === 'open') {
      setDialog({ kind: 'asset', asset });
    } else if (action === 'delete') {
      setDialog({ kind: 'delete', assets: [asset] });
    } else {
      setDialog({ kind: 'pick', mode: action, ids: [asset.id] });
    }
  }

  async function organize(mode: OrganizeMode, ids: string[], folderId: string | null) {
    setBusy(true);
    setDialogError(null);
    try {
      await media.organize(ids, folderId, mode);
      const where = folderId === null ? 'Uncategorized' : (folders.find((folder) => folder.id === folderId)?.name ?? 'the folder');
      setNotice(`${mode === 'move' ? 'Moved' : 'Copied'} ${countLabel(ids.length, 'file')} to ${where}.`);
      setSelection(new Set());
      closeDialog();
      reload();
    } catch (error) {
      setDialogError(messageForMediaError(error));
    } finally {
      setBusy(false);
    }
  }

  // One after another: each file has its own answer, and one that is in use must not stop the others.
  async function removeAssets(assets: MediaAsset[]) {
    setBusy(true);
    setDialogError(null);
    let deleted = 0;
    let lastError: unknown = null;
    for (const asset of assets) {
      try {
        await media.remove(asset.id);
        deleted += 1;
      } catch (error) {
        lastError = error;
      }
    }
    setBusy(false);
    if (deleted > 0) {
      setNotice(`Deleted ${countLabel(deleted, 'file')}.`);
      setSelection(new Set());
      reload();
    }
    if (lastError === null) {
      closeDialog();
    } else if (deleted > 0) {
      closeDialog();
      setProblem(`${countLabel(assets.length - deleted, 'file')} could not be deleted. ${messageForMediaError(lastError)}`);
    } else {
      setDialogError(messageForMediaError(lastError));
    }
  }

  async function removeFolder(folder: MediaFolder) {
    setBusy(true);
    setDialogError(null);
    try {
      await media.removeFolder(folder.id);
      setNotice(`Deleted the folder “${folder.name}”. Its files are still in the library.`);
      closeDialog();
      if (filters.folder === folder.id) {
        change({ folder: '', page: 1 });
      }
      reload();
    } catch (error) {
      setDialogError(messageForMediaError(error));
    } finally {
      setBusy(false);
    }
  }

  function openUpload(files: File[] = []) {
    setNotice(null);
    if (config.state.status === 'ready') {
      setDialog({ kind: 'upload', files });
    } else {
      setProblem('The upload settings could not be loaded. Reload the page and try again.');
    }
  }

  const narrowed = isNarrowed(filters);
  const resetFilters = () => {
    setSearch('');
    change({ tagId: '', size: '', range: '', q: '', page: 1 });
  };
  const defaultFolder = filters.folder !== '' && filters.folder !== UNCATEGORIZED ? filters.folder : '';
  const view: MediaView = filters.view;

  // Beside the files on a wide screen: the file that was opened, or the first of the page until one is.
  const wide = useMediaQuery(PANEL_QUERY);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const active = items.find((asset) => asset.id === activeId) ?? items[0] ?? null;
  const panelAsset = wide && panelOpen ? active : null;
  const dropFiles = canCreate ? (files: File[]) => openUpload(files) : undefined;

  const selectable = canCreate || canDelete;
  const itemProps = { items, filters, selection, selectable, activeId: panelAsset?.id ?? null, abilities, onToggle: toggle, onAction };

  return (
    <div className="studio-wide media-page">
      <header className="media-header">
        <div className="studio-heading">
          <PageTitle documentTitle="Media Library">Media Library</PageTitle>
          <p className="muted">Manage and organize your images, videos and other media assets.</p>
        </div>
        {workspaces.length > 1 ? (
          <div className="filter media-workspace">
            <label htmlFor="media-workspace">{capitalize(words.one)}</label>
            <select
              id="media-workspace"
              value={workspaceId}
              onChange={(event) => setParams(searchFromFilters({ ...noFilters, view: filters.view, workspaceId: event.target.value }))}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </header>

      <div aria-live="polite">
        {notice ? (
          <div className="notice notice-success" role="status">
            <p>{notice}</p>
            <button className="button button-quiet" type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
        {problem ? (
          <ErrorNotice message={problem}>
            <button className="button button-quiet" type="button" onClick={() => setProblem(null)}>
              Dismiss
            </button>
          </ErrorNotice>
        ) : null}
      </div>

      {workspaceState.status === 'loading' ? <Loading text="Loading…" /> : null}
      {workspaceState.status === 'error' ? (
        <ErrorNotice message={messageForMediaLoadError(workspaceState.error, `Your ${words.one === 'workspace' ? 'workspaces' : words.many.toLowerCase()}`)}>
          <button className="button" type="button" onClick={reloadWorkspaces}>
            Try again
          </button>
        </ErrorNotice>
      ) : null}
      {workspaceState.status === 'ready' && workspaces.length === 0 ? (
        <div className="notice">
          <p>There is no {words.one} yet, so there is nowhere to keep files.</p>
        </div>
      ) : null}

      {workspaceId !== '' ? (
        <div className="media-library" data-panel={panelAsset ? 'open' : 'closed'}>
          <LibraryRail
            state={overview.state}
            filters={filters}
            counts={page?.typeCounts ?? null}
            canCreate={canCreate}
            canDelete={canDelete}
            onUpload={() => openUpload()}
            onCreateFolder={() => setDialog({ kind: 'folder' })}
            onDeleteFolder={(folder) => {
              setDialogError(null);
              setDialog({ kind: 'deleteFolder', folder });
            }}
            onRetry={overview.reload}
          />

          <section className="media-main" aria-label="Media">
            <MediaToolbar
              search={search}
              onSearch={setSearch}
              total={page?.totalCount ?? null}
              view={view}
              sort={filters.sort}
              onView={(next) => change({ view: next }, true)}
              onSort={(sort) => change({ sort, page: 1 })}
              onShowDetails={wide && !panelOpen && active !== null ? () => setPanelOpen(true) : undefined}
            />

            <MediaFiltersBar filters={filters} onReset={resetFilters} tags={tags} />

            {selectable ? (
              <SelectionBar
                count={selected.length}
                total={items.length}
                canCreate={canCreate}
                canDelete={canDelete}
                busy={busy}
                onToggleAll={toggleAll}
                onMove={() => setDialog({ kind: 'pick', mode: 'move', ids: selected.map((asset) => asset.id) })}
                onCopy={() => setDialog({ kind: 'pick', mode: 'copy', ids: selected.map((asset) => asset.id) })}
                onDownload={() => download(selected)}
                onDelete={() => setDialog({ kind: 'delete', assets: selected })}
              />
            ) : null}

            <div aria-live="polite" aria-busy={list.state.status === 'loading'}>
              {list.state.status === 'error' ? (
                <ErrorNotice message={messageForMediaLoadError(list.state.error)}>
                  <button className="button" type="button" onClick={list.reload}>
                    Try again
                  </button>
                </ErrorNotice>
              ) : null}

              {list.state.status === 'loading' && !page ? <Loading text="Loading files…" /> : null}

              {page && items.length === 0 && list.state.status !== 'error' ? (
                <div className="media-empty">
                  <div className="notice content-empty">
                    {narrowed || filters.type !== '' || filters.folder !== '' ? (
                      <>
                        <p>No files match what you chose.</p>
                        {narrowed ? (
                          <button className="button" type="button" onClick={resetFilters}>
                            Reset filters
                          </button>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <p>There are no files yet.</p>
                        {canCreate ? <p className="muted">Use “Upload” to add your first file.</p> : null}
                      </>
                    )}
                  </div>
                  {dropFiles ? <DropTile onFiles={dropFiles} /> : null}
                </div>
              ) : null}

              {page && items.length > 0 && list.state.status !== 'error' ? (
                <div className={`media-list${list.state.status === 'loading' ? ' is-refreshing' : ''}`}>
                  {view === 'grid' ? <MediaGrid {...itemProps} onFiles={dropFiles} /> : <MediaRows {...itemProps} />}
                  <nav className="media-footer" aria-label="Media pages">
                    <p>
                      Showing {items.length} of {countLabel(page.totalCount, 'asset')} • Page {page.page} of {page.totalPages}
                    </p>
                    <div className="media-footer-buttons">
                      <button className="button" type="button" disabled={page.page <= 1} onClick={() => change({ page: page.page - 1 })}>
                        <UiIcon name="chevronLeft" />
                        Previous
                      </button>
                      <button className="button" type="button" disabled={page.page >= page.totalPages} onClick={() => change({ page: page.page + 1 })}>
                        Next
                        <UiIcon name="chevronRight" />
                      </button>
                    </div>
                  </nav>
                </div>
              ) : null}
            </div>
          </section>

          {panelAsset ? (
            <AssetPanel
              asset={panelAsset}
              folders={folders}
              canCreate={canCreate}
              canDelete={canDelete}
              onMove={() => onAction('move', panelAsset)}
              onDelete={() => onAction('delete', panelAsset)}
              onCollapse={() => setPanelOpen(false)}
            />
          ) : null}
        </div>
      ) : null}

      {dialog?.kind === 'upload' && config.state.status === 'ready' ? (
        <UploadDialog
          workspaceId={workspaceId}
          folders={folders}
          defaultFolderId={defaultFolder}
          config={config.state.data}
          initialFiles={dialog.files}
          onUploaded={reload}
          onClose={closeDialog}
        />
      ) : null}

      {dialog?.kind === 'folder' ? (
        <CreateFolderDialog
          workspaceId={workspaceId}
          onClose={closeDialog}
          onCreated={(folder) => {
            setNotice(`Created the folder “${folder.name}”.`);
            closeDialog();
            overview.reload();
          }}
        />
      ) : null}

      {dialog?.kind === 'asset' ? (
        <AssetDialog
          asset={dialog.asset}
          folders={folders}
          canDelete={canDelete}
          onClose={closeDialog}
          onDelete={() => setDialog({ kind: 'delete', assets: [dialog.asset] })}
        />
      ) : null}

      {dialog?.kind === 'pick' ? (
        <FolderPickerDialog
          mode={dialog.mode}
          count={dialog.ids.length}
          folders={folders}
          busy={busy}
          error={dialogError}
          onClose={closeDialog}
          onChoose={(folderId) => void organize(dialog.mode, dialog.ids, folderId)}
        />
      ) : null}

      {dialog?.kind === 'delete' ? (
        <ConfirmDialog
          title={dialog.assets.length === 1 ? 'Delete this file?' : `Delete ${countLabel(dialog.assets.length, 'file')}?`}
          confirmLabel="Delete"
          danger
          busy={busy}
          error={dialogError}
          onConfirm={() => void removeAssets(dialog.assets)}
          onCancel={closeDialog}
        >
          <p>
            {dialog.assets.length === 1 ? <strong>{dialog.assets[0]?.fileName}</strong> : 'These files'} will be deleted for good, with their folders and tags. This cannot
            be undone.
          </p>
        </ConfirmDialog>
      ) : null}

      {dialog?.kind === 'deleteFolder' ? (
        <ConfirmDialog
          title="Delete this folder?"
          confirmLabel="Delete folder"
          danger
          busy={busy}
          error={dialogError}
          onConfirm={() => void removeFolder(dialog.folder)}
          onCancel={closeDialog}
        >
          <p>
            <strong>{dialog.folder.name}</strong> will be deleted. The {countLabel(dialog.folder.assetCount, 'file')} in it are not deleted: they stay in the library.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
