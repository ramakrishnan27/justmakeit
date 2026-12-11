import { useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import type { MediaAsset } from '@/api/media';
import { UiIcon } from '@/components/icons/UiIcon';
import { formatDate } from '@/lib/format';
import { dimensionsLabel, extensionOf, formatBytes, mediaTypeLabel, tagTone } from '@/lib/media';
import { AssetMenu, type Abilities, type AssetAction } from './AssetMenu';
import { searchFromFilters, type MediaFilters } from './mediaFilters';
import { MediaThumb } from './MediaThumb';

interface ItemsProps {
  items: readonly MediaAsset[];
  filters: MediaFilters;
  selection: ReadonlySet<string>;
  /** Whether there is anything to do with a ticked file: tick boxes are drawn only then. */
  selectable: boolean;
  /** The file the details panel is about, marked in the list. */
  activeId: string | null;
  abilities: Abilities;
  onToggle: (id: string) => void;
  onAction: (action: AssetAction, asset: MediaAsset) => void;
}

/** One tick box that names the file it is for. The box is as big as every control is, and sits on the corner of the file. */
function SelectBox({ asset, selected, onToggle }: { asset: MediaAsset; selected: boolean; onToggle: (id: string) => void }) {
  return (
    <label className="media-check">
      <input type="checkbox" checked={selected} onChange={() => onToggle(asset.id)} />
      <span className="visually-hidden">Select {asset.fileName}</span>
    </label>
  );
}

/** A file's tags, each a link that narrows the list to that tag (and takes the filter off again). */
function Tags({ asset, filters }: { asset: MediaAsset; filters: MediaFilters }) {
  if (asset.tags.length === 0) {
    return null;
  }
  return (
    <ul className="tag-list" aria-label="Tags">
      {asset.tags.map((tag) => (
        <li key={tag.id}>
          <Link
            className="media-tag"
            data-tone={tagTone(tag.name)}
            to={{ search: searchFromFilters({ ...filters, tagId: filters.tagId === tag.id ? '' : tag.id, page: 1 }).toString() }}
            aria-current={filters.tagId === tag.id ? 'page' : undefined}
          >
            #{tag.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The dashed box at the end of the grid: drop files on it, or press it, and the upload dialog opens. */
export function DropTile({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false);
  const drop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setOver(false);
    onFiles(Array.from(event.dataTransfer.files));
  };
  return (
    <button
      className="media-droptile"
      type="button"
      data-over={over ? 'true' : undefined}
      onClick={() => onFiles([])}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <UiIcon name="upload" />
      <span>+ Drag &amp; drop files here to upload</span>
    </button>
  );
}

/** The files as cards: a large picture with its kind in the corner, then the name, the tags, the size and the date. */
export function MediaGrid({
  items,
  filters,
  selection,
  selectable,
  activeId,
  abilities,
  onToggle,
  onAction,
  onFiles,
}: ItemsProps & {
  /** Absent for someone who may not add files: no drop box then. */
  onFiles?: (files: File[]) => void;
}) {
  return (
    <ul className="media-grid media-cards" aria-label="Files">
      {items.map((asset) => {
        const extension = extensionOf(asset.fileName).slice(1).toUpperCase();
        return (
          <li
            key={asset.id}
            className="media-tile"
            data-selected={selection.has(asset.id) ? 'true' : undefined}
            data-active={activeId === asset.id ? 'true' : undefined}
          >
            {selectable ? <SelectBox asset={asset} selected={selection.has(asset.id)} onToggle={onToggle} /> : null}
            <button type="button" className="media-open" aria-label={`View ${asset.fileName}`} onClick={() => onAction('open', asset)}>
              <span className="media-thumb">
                <MediaThumb asset={asset} />
              </span>
            </button>
            {extension ? (
              <span className="media-kind" aria-hidden="true">
                <UiIcon name="file" />
                {extension}
              </span>
            ) : null}
            <div className="media-info">
              <div className="media-info-text">
                <span className="media-name" title={asset.fileName}>
                  {asset.fileName}
                </span>
                <Tags asset={asset} filters={filters} />
                <span className="media-sub">
                  {formatBytes(asset.sizeBytes)} · {formatDate(asset.createdAt)}
                </span>
              </div>
              <AssetMenu asset={asset} abilities={abilities} onAction={onAction} />
            </div>
          </li>
        );
      })}
      {onFiles ? (
        <li className="media-drop-cell">
          <DropTile onFiles={onFiles} />
        </li>
      ) : null}
    </ul>
  );
}

/** The same files as rows: a small picture, the name with its tags, and the kind, size, dimensions and date beside it. */
export function MediaRows({ items, filters, selection, selectable, activeId, abilities, onToggle, onAction }: ItemsProps) {
  return (
    <ul className="media-rows" aria-label="Files">
      {items.map((asset) => {
        const dimensions = dimensionsLabel(asset);
        return (
          <li
            key={asset.id}
            className="media-row"
            data-selected={selection.has(asset.id) ? 'true' : undefined}
            data-active={activeId === asset.id ? 'true' : undefined}
          >
            {selectable ? <SelectBox asset={asset} selected={selection.has(asset.id)} onToggle={onToggle} /> : null}
            <button type="button" className="media-open media-row-thumb" aria-label={`View ${asset.fileName}`} onClick={() => onAction('open', asset)}>
              <span className="media-thumb">
                <MediaThumb asset={asset} />
              </span>
            </button>
            <div className="media-row-text">
              <span className="media-name" title={asset.fileName}>
                {asset.fileName}
              </span>
              <span className="media-sub">
                {mediaTypeLabel(asset.mediaType)} · {formatBytes(asset.sizeBytes)}
                {dimensions ? ` · ${dimensions}` : ''} · {formatDate(asset.createdAt)}
              </span>
              <Tags asset={asset} filters={filters} />
            </div>
            <AssetMenu asset={asset} abilities={abilities} onAction={onAction} />
          </li>
        );
      })}
    </ul>
  );
}
