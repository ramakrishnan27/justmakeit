import { UiIcon } from '@/components/icons/UiIcon';
import { countLabel } from '@/lib/format';

/**
 * The bar of what is ticked: a box that ticks every file of the page, how many are ticked, and what can be done with them. Move to, Copy
 * and Delete are drawn only for those who may; all are off while nothing is ticked or something is being done.
 */
export function SelectionBar({
  count,
  total,
  canCreate,
  canDelete,
  busy,
  onToggleAll,
  onMove,
  onCopy,
  onDownload,
  onDelete,
}: {
  count: number;
  total: number;
  canCreate: boolean;
  canDelete: boolean;
  busy: boolean;
  onToggleAll: () => void;
  onMove: () => void;
  onCopy: () => void;
  onDownload: () => void;
  onDelete: () => void;
}) {
  const none = count === 0 || busy;
  return (
    <div className="media-selection" role="group" aria-label="Selected files">
      <label className="media-check">
        <input
          type="checkbox"
          checked={total > 0 && count === total}
          ref={(box) => {
            if (box) {
              box.indeterminate = count > 0 && count < total;
            }
          }}
          onChange={onToggleAll}
          disabled={total === 0}
        />
        <span className="visually-hidden">Select all files on this page</span>
      </label>
      <span className="media-selected" aria-live="polite">
        {countLabel(count, 'item')} selected
      </span>
      {canCreate ? (
        <>
          <button className="button button-quiet" type="button" disabled={none} onClick={onMove}>
            <UiIcon name="folderPlus" />
            Move to
          </button>
          <button className="button button-quiet" type="button" disabled={none} onClick={onCopy}>
            <UiIcon name="copy" />
            Copy
          </button>
        </>
      ) : null}
      <button className="button button-quiet" type="button" disabled={none} onClick={onDownload}>
        <UiIcon name="download" />
        Download
      </button>
      {canDelete ? (
        <button className="button button-quiet" type="button" disabled={none} onClick={onDelete}>
          <UiIcon name="trash" />
          Delete
        </button>
      ) : null}
    </div>
  );
}
