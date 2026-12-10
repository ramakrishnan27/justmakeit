import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDismiss } from '@/lib/uiHooks';
import type { CalendarEntry } from './calendarItems';

/**
 * What the right button (or the menu key, or a long press where the browser sends one) does on the calendar. `open…` answers false
 * when there is nothing to offer, so the browser's own menu shows; `…Menu` draws the menu inside the place it belongs to.
 */
export interface Contexts {
  openDay: (day: string, hour?: number) => boolean;
  openItem: (item: CalendarEntry) => boolean;
  dayMenu: (day: string, hour?: number) => ReactNode;
  itemMenu: (item: CalendarEntry) => ReactNode;
}

export interface MenuChoice {
  label: string;
  icon: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onChoose: () => void;
}

/**
 * A short menu of choices. It sits inside the day or the entry it was opened on (the stylesheet places it; nothing is positioned
 * from script). The first choice takes the focus, the arrow keys move, and Escape, Tab or a press outside close it. Focus goes back
 * to where it was before a choice is carried out, so a dialog that choice opens returns there too. Nothing done in the menu reaches
 * the day around it.
 */
export function ContextMenu({
  label,
  heading,
  note,
  choices,
  onClose,
}: {
  label: string;
  heading: string;
  note?: string;
  choices: readonly MenuChoice[];
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const from = useRef(opener);
  useDismiss(true, onClose, menu, from);

  const enabled = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];

  useEffect(() => {
    enabled()[0]?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      onClose();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    event.preventDefault();
    const items = enabled();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }

  return (
    <div
      className="menu-popover cal-context"
      role="menu"
      aria-label={label}
      ref={menu}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={onKeyDown}
    >
      <p className="cal-context-head" aria-hidden="true">
        {heading}
      </p>
      {choices.map((choice) => (
        <button
          key={choice.label}
          type="button"
          role="menuitem"
          className={`menu-item${choice.danger ? ' menu-item-danger' : ''}`}
          disabled={choice.disabled}
          onClick={() => {
            onClose();
            from.current?.focus();
            choice.onChoose();
          }}
        >
          {choice.icon}
          {choice.label}
        </button>
      ))}
      {note ? <p className="cal-context-note muted">{note}</p> : null}
    </div>
  );
}
