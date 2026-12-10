import { useState, type DragEvent, type MouseEvent, type ReactNode } from 'react';
import { entriesLabel, type CalendarEntry } from './calendarItems';
import type { Contexts } from './ContextMenu';
import { WEEKDAYS, dayStart, longDayLabel, monthGrid, sameMonth, shortDayLabel, weekDays } from './dates';
import { EventChip, type Dragging } from './EventChip';

export interface ViewProps {
  /** The selected day. */
  date: string;
  today: string;
  days: Map<string, CalendarEntry[]>;
  onSelect: (day: string) => void;
  dragging: Dragging;
  /** The menus of the right button. */
  context: Contexts;
  /** A post is being dragged: places light up as it passes over them. */
  active: boolean;
  /** Where the dragged post was let go: a day, and in the day view an hour. */
  onDrop: (day: string, hour?: number) => void;
}

/** How many posts a day of the month shows before the rest become "+2 more". */
const IN_A_CELL = 3;

/** The handlers of a place a post can be let go, and whether one is over it now. */
function useDropTarget(active: boolean) {
  const [over, setOver] = useState<string | null>(null);

  return {
    over: active ? over : null,
    handlers: (key: string, drop: () => void) => ({
      onDragOver: (event: DragEvent) => {
        if (active) {
          // Without this the browser refuses the drop.
          event.preventDefault();
          setOver(key);
        }
      },
      onDragLeave: (event: DragEvent) => {
        // Moving from the place to something inside it is not leaving.
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setOver((current) => (current === key ? null : current));
        }
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        setOver(null);
        drop();
      },
    }),
  };
}

const classes = (...names: Array<string | false>) => names.filter(Boolean).join(' ');

const dayName = (key: string, items: readonly CalendarEntry[]) =>
  `${longDayLabel(key)}, ${items.length === 0 ? 'nothing planned' : entriesLabel(items)}`;

/** The right button on a day or an hour: its menu, unless there is nothing to offer. */
const onDayContext = (context: Contexts, day: string, hour?: number) => (event: MouseEvent) => {
  if (context.openDay(day, hour)) {
    event.preventDefault();
  }
};

export function MonthView({ date, today, days, onSelect, dragging, context, active, onDrop }: ViewProps) {
  const target = useDropTarget(active);

  return (
    <div className="cal-month">
      <div className="cal-weekdays" aria-hidden="true">
        {WEEKDAYS.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <ul className="cal-grid" aria-label="Days of the month">
        {monthGrid(date).map((key) => {
          const items = days.get(key) ?? [];
          const more = items.length - IN_A_CELL;
          return (
            <li
              key={key}
              data-day={key}
              className={classes(
                'cal-cell',
                !sameMonth(key, date) && 'is-outside',
                key === date && 'is-selected',
                key === today && 'is-today',
                target.over === key && 'is-over',
              )}
              onClick={() => onSelect(key)}
              onContextMenu={onDayContext(context, key)}
              {...target.handlers(key, () => onDrop(key))}
            >
              {context.dayMenu(key)}
              <button type="button" className="cal-date" aria-pressed={key === date} aria-label={dayName(key, items)}>
                {dayStart(key).getDate()}
              </button>
              {items.length > 0 ? (
                <ul className="cal-chips">
                  {items.slice(0, IN_A_CELL).map((item) => (
                    <ChipRow key={item.id} item={item} dragging={dragging} context={context} />
                  ))}
                </ul>
              ) : null}
              {more > 0 ? (
                <button type="button" className="cal-more">
                  +{more} more
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function WeekView({ date, today, days, onSelect, dragging, context, active, onDrop }: ViewProps) {
  const target = useDropTarget(active);

  return (
    <ul className="cal-week" aria-label="Days of the week">
      {weekDays(date).map((key) => {
        const items = days.get(key) ?? [];
        return (
          <li
            key={key}
            data-day={key}
            className={classes('cal-column', key === date && 'is-selected', key === today && 'is-today', target.over === key && 'is-over')}
            onClick={() => onSelect(key)}
            onContextMenu={onDayContext(context, key)}
            {...target.handlers(key, () => onDrop(key))}
          >
            {context.dayMenu(key)}
            <button type="button" className="cal-column-head" aria-pressed={key === date} aria-label={dayName(key, items)}>
              {shortDayLabel(key)}
            </button>
            <Chips items={items} dragging={dragging} context={context} empty={<span className="cal-empty muted">–</span>} />
          </li>
        );
      })}
    </ul>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const hourFormat = new Intl.DateTimeFormat('en', { hour: 'numeric' });

export function DayView({ date, days, dragging, context, active, onDrop }: ViewProps) {
  const target = useDropTarget(active);
  const items = days.get(date) ?? [];

  return (
    <ol className="cal-hours" aria-label={`Hours of ${longDayLabel(date)}`}>
      {HOURS.map((hour) => {
        const here = items.filter((item) => new Date(item.at).getHours() === hour);
        const key = String(hour);
        return (
          <li
            key={hour}
            data-hour={hour}
            className={classes('cal-hour', target.over === key && 'is-over')}
            onContextMenu={onDayContext(context, date, hour)}
            {...target.handlers(key, () => onDrop(date, hour))}
          >
            {context.dayMenu(date, hour)}
            <span className="cal-hour-label">{hourFormat.format(new Date(2000, 0, 1, hour))}</span>
            <Chips items={here} dragging={dragging} context={context} />
          </li>
        );
      })}
    </ol>
  );
}

/** One entry in its day, with its own menu: the right button on it does not reach the day. */
function ChipRow({ item, dragging, context }: { item: CalendarEntry; dragging: Dragging; context: Contexts }) {
  return (
    <li
      onContextMenu={(event) => {
        event.stopPropagation();
        if (context.openItem(item)) {
          event.preventDefault();
        }
      }}
    >
      <EventChip item={item} dragging={dragging} />
      {context.itemMenu(item)}
    </li>
  );
}

function Chips({
  items,
  dragging,
  context,
  empty = null,
}: {
  items: readonly CalendarEntry[];
  dragging: Dragging;
  context: Contexts;
  empty?: ReactNode;
}) {
  if (items.length === 0) {
    return empty;
  }
  return (
    <ul className="cal-chips">
      {items.map((item) => (
        <ChipRow key={item.id} item={item} dragging={dragging} context={context} />
      ))}
    </ul>
  );
}
