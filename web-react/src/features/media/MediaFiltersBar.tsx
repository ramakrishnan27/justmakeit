import type { MediaTagCount } from '@/api/media';
import type { MediaFilters } from './mediaFilters';

/**
 * The line that says the files are narrowed, with Reset: after a tag on a card was chosen, or when the address asks for a size or a
 * date. There is nothing to show otherwise, since the search box clears itself.
 */
export function MediaFiltersBar({ filters, onReset, tags }: { filters: MediaFilters; onReset: () => void; tags: readonly MediaTagCount[] }) {
  if (filters.tagId === '' && filters.size === '' && filters.range === '') {
    return null;
  }

  const tag = tags.find((entry) => entry.id === filters.tagId);
  return (
    <div className="media-filtered" role="group" aria-label="Filter media">
      <p>{tag ? `Filtered by #${tag.name}` : 'Filtered'}</p>
      <button className="button button-quiet" type="button" onClick={onReset}>
        Reset
      </button>
    </div>
  );
}
