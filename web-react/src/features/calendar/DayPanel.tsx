import { Link } from 'react-router-dom';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { Badge } from '@/components/ui/Badge';
import { PlatformIcon } from '@/features/content/icons';
import { platformName, statusTone } from '@/lib/content';
import { countLabel } from '@/lib/format';
import {
  actionsOf,
  cancelLabel,
  entriesLabel,
  entryStatusLabel,
  isCampaign,
  moveKindOf,
  platformCounts,
  type CalendarAbilities,
  type CalendarEntry,
} from './calendarItems';
import { addDays, panelDayLabel, timeLabel } from './dates';
import { ItemMark, itemTitle, toneOf } from './EventChip';

export type PanelAction = 'move' | 'duplicate' | 'unschedule' | 'delete';

/**
 * The selected day: how many posts and campaigns, where they go, and each of them with what this person may do to it. "Move" is how
 * one changes its time without dragging (the only way on a touch screen).
 */
export function DayPanel({
  date,
  items,
  abilities,
  busyId,
  workspaceName,
  canAdd,
  onDate,
  onAction,
  onAdd,
}: {
  date: string;
  items: readonly CalendarEntry[];
  abilities: CalendarAbilities;
  busyId: string | null;
  /** The name of a post's product or client; null where it is not worth saying (a creator has one). */
  workspaceName: (id: string) => string | null;
  /** Whether a post can be started on this day (the person may write, and the day is not over). */
  canAdd: boolean;
  onDate: (day: string) => void;
  onAction: (action: PanelAction, item: CalendarEntry) => void;
  onAdd: () => void;
}) {
  const counts = [...platformCounts(items)];
  const campaigns = items.filter(isCampaign).length;

  return (
    <section className="card cal-panel" aria-labelledby="cal-panel-title">
      <header className="cal-panel-head">
        <h2 id="cal-panel-title">{panelDayLabel(date)}</h2>
        <div className="cal-arrows">
          <button type="button" className="button button-icon" aria-label="Previous day" onClick={() => onDate(addDays(date, -1))}>
            <UiIcon name="chevronLeft" />
          </button>
          <button type="button" className="button button-icon" aria-label="Next day" onClick={() => onDate(addDays(date, 1))}>
            <UiIcon name="chevronRight" />
          </button>
        </div>
      </header>

      <div className="cal-summary">
        <strong>{entriesLabel(items)}</strong>
        {counts.length > 0 || campaigns > 0 ? (
          <ul aria-label="Per platform">
            {counts.map(([platform, count]) => (
              <li key={platform} className="cal-count" data-tone={platform}>
                <PlatformIcon platform={platform} decorative />
                <span className="visually-hidden">{platformName(platform)}: </span>
                {count}
              </li>
            ))}
            {campaigns > 0 ? (
              <li className="cal-count" data-tone="email">
                <Icon name="mail" />
                <span className="visually-hidden">Email: </span>
                {campaigns}
              </li>
            ) : null}
          </ul>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="cal-nothing">
          <p className="muted">Nothing planned for this day.</p>
          {canAdd ? (
            <button type="button" className="button" onClick={onAdd}>
              <UiIcon name="plus" />
              Add a post
            </button>
          ) : null}
        </div>
      ) : (
        <ul className="cal-events">
          {items.map((item) => (
            <PanelItem
              key={item.id}
              item={item}
              abilities={abilities}
              busy={busyId === item.id}
              workspace={workspaceName(item.workspaceId)}
              onAction={onAction}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function PanelItem({
  item,
  abilities,
  busy,
  workspace,
  onAction,
}: {
  item: CalendarEntry;
  abilities: CalendarAbilities;
  busy: boolean;
  workspace: string | null;
  onAction: (action: PanelAction, item: CalendarEntry) => void;
}) {
  const title = itemTitle(item);
  const campaign = isCampaign(item);
  const actions = actionsOf(item, abilities);
  const move = moveKindOf(item, abilities);
  const open = actions.includes('edit') ? 'Edit' : 'Open';
  const moveLabel = item.status === 'failed' ? 'Schedule again' : 'Move';
  const address = campaign ? `/campaigns/${item.id}` : `/content-studio/${item.id}`;
  const about = campaign
    ? ['Email campaign', countLabel(item.recipients ?? 0, 'recipient'), workspace]
    : [item.platforms.map((target) => platformName(target.platform)).join(', ') || 'No platform yet', workspace];

  const button = (action: PanelAction, label: string, icon: 'clock' | 'copy' | 'undo' | 'trash') => (
    <button
      type="button"
      className="button button-icon"
      aria-label={`${label} “${title}”`}
      title={label}
      disabled={busy}
      onClick={() => onAction(action, item)}
    >
      <UiIcon name={icon} />
    </button>
  );

  return (
    <li className="cal-event" aria-label={title}>
      <span className="cal-event-mark" data-tone={toneOf(item)}>
        <ItemMark item={item} />
      </span>
      <div className="cal-event-body">
        <p className="cal-event-time">
          <time dateTime={item.at}>{timeLabel(item.at)}</time>
          <Badge tone={statusTone(item.status)}>{entryStatusLabel(item)}</Badge>
        </p>
        <h3>{title}</h3>
        {item.excerpt && item.excerpt !== title ? <p className="cal-event-excerpt muted">{item.excerpt}</p> : null}
        <p className="cal-event-meta muted">{about.filter(Boolean).join(' · ')}</p>
        <div className="cal-event-actions">
          <Link className="button button-icon" to={address} aria-label={`${open} “${title}”`} title={open}>
            <UiIcon name={open === 'Edit' ? 'pencil' : 'eye'} />
          </Link>
          {move ? button('move', moveLabel, 'clock') : null}
          {actions.includes('duplicate') ? button('duplicate', 'Duplicate', 'copy') : null}
          {actions.includes('unschedule') ? button('unschedule', cancelLabel(item), 'undo') : null}
          {actions.includes('delete') ? button('delete', 'Delete', 'trash') : null}
        </div>
      </div>
    </li>
  );
}
