import { useId } from 'react';
import { mediaFileUrl, type MediaAsset, type MediaFolder } from '@/api/media';
import { UiIcon } from '@/components/icons/UiIcon';
import { Modal } from '@/components/ui/Modal';
import { AssetDetails } from './AssetDetails';

/**
 * The details of a file where there is no room for a panel beside the files. Delete is offered to those who may and only for a file nothing
 * uses; the page asks again before it deletes.
 */
export function AssetDialog({
  asset,
  folders,
  canDelete,
  onDelete,
  onClose,
}: {
  asset: MediaAsset;
  folders: readonly MediaFolder[];
  canDelete: boolean;
  onDelete: () => void;
  onClose: () => void;
}) {
  const titleId = useId();

  return (
    <Modal titleId={titleId} onClose={onClose}>
      <h2 id={titleId} className="media-dialog-title">
        {asset.fileName}
      </h2>

      <AssetDetails key={asset.id} asset={asset} folders={folders} />

      <div className="confirm-actions">
        {canDelete && asset.usageCount === 0 ? (
          <button className="button button-danger" type="button" onClick={onDelete}>
            <UiIcon name="trash" />
            Delete
          </button>
        ) : null}
        <a className="button" href={mediaFileUrl(asset.id, { download: true })} download={asset.fileName}>
          <UiIcon name="download" />
          Download
        </a>
        <button className="button button-primary" type="button" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}
