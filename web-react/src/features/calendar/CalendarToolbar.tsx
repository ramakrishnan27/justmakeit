import { useCallback, useRef, useState } from 'react';
import { CONTENT_TYPES, type PlatformRule, type SocialPlatform } from '@/api/content';
import type { Workspace } from '@/api/types';
import { UiIcon } from '@/components/icons/UiIcon';
import { platformName } from '@/lib/content';
import { useDismiss } from '@/lib/uiHooks';
import { EVENT_KINDS, EventKindIcon } from './CreateEventDialog';
import { STATUS_CHIPS, isNarrowed, toggled, type CalendarFilters, type CalendarPlatform, type StatusChip } from './calendarFilters';
import { EMAIL_CAMPAIGN } from './calendarItems';
import { addMonths, isDayKey, monthLabel } from './dates';

/** "Create Action": what can be scheduled from the calendar. A post or an email campaign, by whoever may write them. */
export function CreateEventMenu({ onCreatePost, onCreateCampaign }: { onCreatePost?: () => void; onCreateCampaign?: () => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, anchor, button);

  return (
    <div className="menu-anchor" ref={anchor}>
      <button
        className="button button-primary"
        type="button"
        ref={button}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <UiIcon name="plus" />
        Create Action
        <UiIcon name="chevron" />
      </button>
      {open ? (
        <ul className="menu-popover menu-popover-end" role="menu" aria-label="Kind of action">
          {EVENT_KINDS.map((kind) => {
            const make = kind.value === 'post' ? onCreatePost : onCreateCampaign;
            return (
              <li key={kind.value} role="none">
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  disabled={!make}
                  onClick={() => {
                    close();
                    // Focus goes back to this button when the dialog closes.
                    button.current?.focus();
                    make?.();
                  }}
                >
                  <EventKindIcon kind={kind.value} />
                  {kind.label}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

const MONTHS = Array.from({ length: 12 }, (_, month) => new Intl.DateTimeFormat('en', { month: 'short' }).format(new Date(2000, month, 1)));

/** The title over the grid, which opens a choice of month and year. */
export function MonthPicker({ title, date, onDate }: { title: string; date: string; onDate: (day: string) => void }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(() => Number(date.slice(0, 4)));
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, anchor, button);
  const month = Number(date.slice(5, 7)) - 1;
  const here = Number(date.slice(0, 4));

  return (
    <div className="menu-anchor" ref={anchor}>
      <h2 className="cal-title">
        <button
          type="button"
          className="button button-quiet"
          ref={button}
          aria-expanded={open}
          aria-label={`${title}, choose a month`}
          onClick={() => {
            setYear(here);
            setOpen((value) => !value);
          }}
        >
          {title}
          <UiIcon name="chevron" />
        </button>
      </h2>
      {open ? (
        <div className="menu-popover cal-months" role="group" aria-label="Month and year">
          <div className="cal-year">
            <button type="button" className="button button-icon" aria-label="Previous year" onClick={() => setYear((value) => value - 1)}>
              <UiIcon name="chevronLeft" />
            </button>
            <strong aria-live="polite">{year}</strong>
            <button type="button" className="button button-icon" aria-label="Next year" onClick={() => setYear((value) => value + 1)}>
              <UiIcon name="chevronRight" />
            </button>
          </div>
          <ul>
            {MONTHS.map((name, index) => (
              <li key={name}>
                <button
                  type="button"
                  className="button button-quiet"
                  aria-label={monthLabel(`${year}-${String(index + 1).padStart(2, '0')}-01`)}
                  aria-pressed={year === here && index === month}
                  onClick={() => {
                    onDate(addMonths(date, (year - here) * 12 + index - month));
                    close();
                    button.current?.focus();
                  }}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The statuses, any number of them at once: a button that says what is chosen and opens a list of tick boxes. Nothing ticked means
 * every status. The list stays open while ticking; Escape or a press outside closes it.
 */
function StatusFilter({ chosen, onChange }: { chosen: readonly StatusChip[]; onChange: (statuses: StatusChip[]) => void }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, anchor, button);

  const first = STATUS_CHIPS.find((status) => status.value === chosen[0]);
  const summary = chosen.length === 0 ? 'All Statuses' : chosen.length === 1 ? (first?.label ?? '') : `${chosen.length} statuses`;

  return (
    <div className="menu-anchor cal-status" ref={anchor}>
      <button
        type="button"
        className="cal-select cal-status-button"
        ref={button}
        aria-label={`Status: ${summary}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {summary}
        <UiIcon name="chevron" />
      </button>
      {open ? (
        <div className="menu-popover cal-status-list" role="group" aria-label="Status">
          {STATUS_CHIPS.map((status) => (
            <label key={status.value} className="menu-item">
              <input type="checkbox" checked={chosen.includes(status.value)} onChange={() => onChange(toggled(chosen, status.value))} />
              <span className="cal-dot" data-status={status.value} aria-hidden="true" />
              {status.label}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Product or client, platforms, kind of content and status, and a date to jump to. */
export function CalendarFilterBar({
  filters,
  onChange,
  onReset,
  rules,
  workspaces,
  workspaceWords,
  campaigns,
}: {
  filters: CalendarFilters;
  onChange: (partial: Partial<CalendarFilters>) => void;
  onReset: () => void;
  rules: readonly PlatformRule[];
  workspaces: readonly Workspace[];
  /** Null where there is nothing to choose between (an individual creator). */
  workspaceWords: { one: string; many: string } | null;
  /** Whether this person's calendar holds campaigns, so email can be chosen. */
  campaigns: boolean;
}) {
  // The platforms the organization may use, and any chosen in the address that is not one of them, so it can be taken off.
  const offered: SocialPlatform[] = rules.filter((rule) => rule.enabled || filters.platforms.includes(rule.platform)).map((rule) => rule.platform);
  const chosen = filters.platforms;
  const email = campaigns || chosen.includes('email');
  const selected = chosen.length === 0 ? '' : chosen.length === 1 ? (chosen[0] as string) : 'several';

  return (
    <div className="cal-filters" role="group" aria-label="Filters">
      {workspaceWords ? (
        <select
          className="cal-select"
          aria-label={workspaceWords.one.charAt(0).toUpperCase() + workspaceWords.one.slice(1)}
          value={filters.workspaceId}
          onChange={(event) => onChange({ workspaceId: event.target.value })}
        >
          <option value="">All {workspaceWords.many.toLowerCase()}</option>
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </select>
      ) : null}

      <select
        className="cal-select"
        aria-label="Platform"
        value={selected}
        onChange={(event) => onChange({ platforms: event.target.value ? [event.target.value as CalendarPlatform] : [] })}
      >
        <option value="">All Platforms</option>
        {selected === 'several' ? (
          <option value="several" disabled>
            {chosen.length} platforms
          </option>
        ) : null}
        {offered.map((platform) => (
          <option key={platform} value={platform}>
            {platformName(platform)}
          </option>
        ))}
        {email ? <option value="email">Email</option> : null}
      </select>

      <select
        className="cal-select"
        aria-label="Type"
        value={filters.type}
        onChange={(event) => onChange({ type: event.target.value as CalendarFilters['type'] })}
      >
        <option value="">All Types</option>
        {CONTENT_TYPES.map((type) => (
          <option key={type.value} value={type.value}>
            {type.label}
          </option>
        ))}
        {campaigns || filters.type === EMAIL_CAMPAIGN ? <option value={EMAIL_CAMPAIGN}>Email Campaign</option> : null}
      </select>

      <StatusFilter chosen={filters.statuses} onChange={(statuses) => onChange({ statuses })} />

      {isNarrowed(filters) ? (
        <button type="button" className="button button-quiet" onClick={onReset}>
          Reset
        </button>
      ) : null}

      <input
        className="cal-select cal-jump"
        type="date"
        aria-label="Go to date"
        value={filters.date}
        onChange={(event) => {
          if (isDayKey(event.target.value)) {
            onChange({ date: event.target.value });
          }
        }}
      />
    </div>
  );
}
