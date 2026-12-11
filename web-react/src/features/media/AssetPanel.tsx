import { mediaFileUrl, type MediaAsset, type MediaFolder } from '@/api/media';
import { UiIcon } from '@/components/icons/UiIcon';
import { AssetDetails } from './AssetDetails';

/**
 * "Asset Details", the column beside the files on a wide screen: the chosen file with Download, Move and Delete. Share is listed switched
 * off: nothing shares a file outside the application yet. Delete is offered to those who may and only for a file nothing uses.
 */
export function AssetPanel({
  asset,
  folders,
  canCreate,
  canDelete,
  onMove,
  onDelete,
  onCollapse,
}: {
  asset: MediaAsset;
  folders: readonly MediaFolder[];
  canCreate: boolean;
  canDelete: boolean;
  onMove: () => void;
  onDelete: () => void;
  onCollapse: () => void;
}) {
  return (
    <aside className="media-panel" aria-labelledby="media-panel-title">
      <div className="media-panel-head">
        <h2 id="media-panel-title">Asset Details</h2>
        <button className="button button-icon button-quiet" type="button" aria-label="Close details" onClick={onCollapse}>
          <UiIcon name="chevronRight" />
        </button>
      </div>

      <AssetDetails key={asset.id} asset={asset} folders={folders} />

      <div className="media-panel-actions">
        <button className="button" type="button" disabled>
          Share <span className="menu-soon">Soon</span>
        </button>
        <a className="button" href={mediaFileUrl(asset.id, { download: true })} download={asset.fileName}>
          <UiIcon name="download" />
          Download
        </a>
        {canCreate ? (
          <button className="button" type="button" onClick={onMove}>
            <UiIcon name="folderPlus" />
            Move
          </button>
        ) : null}
        {canDelete && asset.usageCount === 0 ? (
          <button className="button button-quiet media-panel-delete" type="button" onClick={onDelete}>
            <UiIcon name="trash" />
            Delete
          </button>
        ) : null}
      </div>
    </aside>
  );
}
