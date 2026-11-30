import type { DragEvent } from 'react';
import { Icon } from '@/components/icons/Icon';
import { ContentTypeIcon, PlatformIcon } from '@/features/content/icons';
import { contentTypeLabel, platformName } from '@/lib/content';
import { entryStatusLabel, isCampaign, type CalendarEntry } from './calendarItems';
import { timeLabel } from './dates';

/** What dragging needs from the page: whether a post may be dragged, and what happens when one is picked up and let go. */
export interface Dragging {
  canDrag: (item: CalendarEntry) => boolean;
  start: (item: CalendarEntry) => void;
  end: () => void;
}

export const itemTitle = (item: Pick<CalendarEntry, 'title' | 'excerpt'>) => item.title || item.excerpt || 'Untitled';

/** The drawing and colour of an entry: mail for a campaign; for a post its first platform's, or its kind's while it goes nowhere. */
export function ItemMark({ item }: { item: CalendarEntry }) {
  if (item.contentType === 'email_campaign') {
    return <Icon name="mail" />;
  }
  const first = item.platforms[0];
  return first ? <PlatformIcon platform={first.platform} decorative /> : <ContentTypeIcon type={item.contentType} />;
}

export const toneOf = (item: CalendarEntry) => (isCampaign(item) ? 'email' : (item.platforms[0]?.platform ?? 'none'));

/**
 * One post on a day of the grid: icon, time and title, coloured by platform and edged by status. A press on it selects its day
 * (the press reaches the day it sits in), so the side panel shows it with what can be done. A post that may be moved can be
 * dragged; the panel's "Move" button does the same without dragging.
 */
export function EventChip({ item, dragging }: { item: CalendarEntry; dragging: Dragging }) {
  const draggable = dragging.canDrag(item);
  const extra = item.platforms.length - 1;
  const where =
    item.contentType === 'email_campaign'
      ? 'Email campaign'
      : item.platforms.length > 0
        ? item.platforms.map((target) => platformName(target.platform)).join(', ')
        : contentTypeLabel(item.contentType);

  function onDragStart(event: DragEvent) {
    // Firefox starts a drag only when something is set.
    event.dataTransfer?.setData('text/plain', item.id);
    dragging.start(item);
  }

  return (
    <button
      type="button"
      className="cal-chip"
      data-tone={toneOf(item)}
      data-status={item.status}
      draggable={draggable}
      onDragStart={draggable ? onDragStart : undefined}
      onDragEnd={draggable ? dragging.end : undefined}
      aria-label={`${timeLabel(item.at)}, ${itemTitle(item)}, ${where}, ${entryStatusLabel(item)}`}
      title={`${itemTitle(item)} · ${entryStatusLabel(item)}`}
    >
      <span className="cal-chip-mark">
        <ItemMark item={item} />
      </span>
      <span className="cal-chip-text">
        <span className="cal-chip-time">{timeLabel(item.at)}</span>
        <span className="cal-chip-title">{itemTitle(item)}</span>
      </span>
      {extra > 0 ? <span className="cal-chip-extra">+{extra}</span> : null}
    </button>
  );
}
