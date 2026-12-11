import { useState } from 'react';
import { mediaFileUrl, type MediaAsset, type MediaFolder } from '@/api/media';
import { formatDate } from '@/lib/format';
import { dimensionsLabel, extensionOf, formatBytes, formatDuration, mediaTypeLabel, tagTone } from '@/lib/media';
import { MediaTypeIcon } from './MediaThumb';

/**
 * One file in full: the picture, the video or the sound itself, and what is known about it. How long a video or a sound lasts, and a
 * video's size in pixels, are read by the browser from the file as the player loads it. A document has no preview here. Used by the panel
 * beside the files and by the dialog a narrow screen shows; give it the file's id as its key, so what was read does not carry over.
 */
export function AssetDetails({ asset, folders }: { asset: MediaAsset; folders: readonly MediaFolder[] }) {
  const [length, setLength] = useState<string | null>(null);
  const [videoSize, setVideoSize] = useState<string | null>(null);
  const url = mediaFileUrl(asset.id);
  const extension = extensionOf(asset.fileName).slice(1).toUpperCase();
  const resolution = dimensionsLabel(asset) ?? videoSize;
  const inFolders = asset.folderIds.map((id) => folders.find((folder) => folder.id === id)?.name).filter((name): name is string => name !== undefined);

  return (
    <>
      <div className="media-preview">
        {asset.mediaType === 'image' ? (
          <img src={url} alt={asset.fileName} />
        ) : asset.mediaType === 'video' ? (
          // Controls, no autoplay. A caption track is not something a file carries, so there is none to offer.
          <video
            src={url}
            controls
            preload="metadata"
            playsInline
            aria-label={asset.fileName}
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              setLength(formatDuration(video.duration));
              setVideoSize(dimensionsLabel({ width: video.videoWidth, height: video.videoHeight }));
            }}
          />
        ) : asset.mediaType === 'other' && asset.mimeType.startsWith('audio/') ? (
          <audio src={url} controls preload="metadata" aria-label={asset.fileName} onLoadedMetadata={(event) => setLength(formatDuration(event.currentTarget.duration))} />
        ) : (
          <div className="media-glyph media-glyph-large">
            <MediaTypeIcon type={asset.mediaType} />
            <p className="muted small">There is no preview for this kind of file. Download it to open it.</p>
          </div>
        )}
      </div>

      <dl className="media-details">
        <div>
          <dt>File Name</dt>
          <dd>{asset.fileName}</dd>
        </div>
        <div>
          <dt>Type</dt>
          <dd>
            {mediaTypeLabel(asset.mediaType)}
            {extension ? ` - ${extension}` : ''}
          </dd>
        </div>
        {length ? (
          <div>
            <dt>Duration</dt>
            <dd>{length}</dd>
          </div>
        ) : null}
        {resolution ? (
          <div>
            <dt>Resolution</dt>
            <dd>{resolution}</dd>
          </div>
        ) : null}
        <div>
          <dt>Size</dt>
          <dd>{formatBytes(asset.sizeBytes)}</dd>
        </div>
        <div>
          <dt>Uploaded</dt>
          <dd>{formatDate(asset.createdAt, { withTime: true })}</dd>
        </div>
        <div>
          <dt>Location</dt>
          <dd>{inFolders.length > 0 ? inFolders.join(', ') : 'Uncategorized'}</dd>
        </div>
        <div>
          <dt>Tags</dt>
          <dd>
            {asset.tags.length > 0 ? (
              <ul className="tag-list" aria-label="Tags">
                {asset.tags.map((tag) => (
                  <li key={tag.id} className="media-tag" data-tone={tagTone(tag.name)}>
                    #{tag.name}
                  </li>
                ))}
              </ul>
            ) : (
              'None'
            )}
          </dd>
        </div>
        <div>
          <dt>Used in</dt>
          <dd>{asset.usageCount === 0 ? 'Not used yet' : asset.usageCount === 1 ? '1 place' : `${asset.usageCount} places`}</dd>
        </div>
      </dl>
    </>
  );
}
