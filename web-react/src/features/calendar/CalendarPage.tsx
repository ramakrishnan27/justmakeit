import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { useCampaignsApi, type CampaignHandOver } from '@/features/campaigns/hooks';
import { useContentApi, useContentMeta } from '@/features/content/hooks';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { messageForCampaignError, messageForCampaignLoadError, messageForContentError, messageForContentLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useMember } from '@/session/SessionContext';
import { CalendarFilterBar, CreateEventMenu, MonthPicker } from './CalendarToolbar';
import { DayView, MonthView, WeekView, type ViewProps } from './CalendarViews';
import { ContextMenu, type Contexts, type MenuChoice } from './ContextMenu';
import { CreateEventDialog, EventKindIcon } from './CreateEventDialog';
import { DayPanel, type PanelAction } from './DayPanel';
import { itemTitle, type Dragging } from './EventChip';
import { MoveDialog } from './MoveDialog';
import { QuickStats } from './QuickStats';
import { VIEWS, filtersFromSearch, searchFromFilters, type CalendarFilters } from './calendarFilters';
import {
  actionsOf,
  byDay,
  canDrag,
  cancelLabel,
  droppedAt,
  isCampaign,
  matching,
  merged,
  dayOf,
  moveKindOf,
  type CalendarAbilities,
  type CalendarEntry,
} from './calendarItems';
import { addDays, addMonths, dayKey, longDayLabel, monthGrid, monthLabel, rangeOf, sameMonth, shortDayLabel, startTime, timeLabel, weekLabel } from './dates';
import { shownData, useCalendar, useCampaignCalendar } from './useCalendar';

const stepWords = { month: 'month', week: 'week', day: 'day' } as const;

/**
 * The content calendar: what is planned, scheduled and published, by month, week or day, narrowed by product (a company) or client
 * (an agency), platform, kind and status. Opening it needs calendar.view; the posts on it need contentstudio.view, writing them
 * contentstudio.create and moving a scheduled one contentstudio.publish. Email campaigns are on it for someone with campaigns.view
 * (never a creator), with campaigns.create and campaigns.schedule for the same two things. The server checks every request again.
 */
export default function CalendarPage() {
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const isCreator = organization.businessModel === 'creator';
  const content = useContentApi();
  const campaignApi = useCampaignsApi();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const today = dayKey(new Date());
  const filters = useMemo(() => filtersFromSearch(params, today), [params, today]);
  const { view, date } = filters;

  const canCreate = useCan({ permission: PERMISSIONS.contentStudioCreate });
  const canPublish = useCan({ permission: PERMISSIONS.contentStudioPublish });
  const seesCampaigns = useCan({ permission: PERMISSIONS.campaignsView }) && !isCreator;
  const writesCampaigns = useCan({ permission: PERMISSIONS.campaignsCreate }) && seesCampaigns;
  const schedulesCampaigns = useCan({ permission: PERMISSIONS.campaignsSchedule }) && seesCampaigns;

  const change = useCallback(
    (partial: Partial<CalendarFilters>) => setParams(searchFromFilters({ ...filtersFromSearch(params, today), ...partial }, today)),
    [params, setParams, today],
  );

  // The grid of the selected day's month holds that day's week too, so one read serves all three views and the month's numbers.
  const { from, to } = useMemo(() => rangeOf(monthGrid(date)), [date.slice(0, 7)]);
  const { state, reload: reloadPosts } = useCalendar(from, to, filters.workspaceId);
  const { state: campaignState, reload: reloadCampaigns } = useCampaignCalendar(from, to, filters.workspaceId, seesCampaigns);
  const reload = useCallback(() => {
    reloadPosts();
    reloadCampaigns();
  }, [reloadPosts, reloadCampaigns]);
  const { state: meta } = useContentMeta();
  const { state: workspaceState } = useWorkspaces();
  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];

  const data = shownData(state);
  const campaignData = shownData(campaignState);
  const items = useMemo(() => merged(data?.items ?? [], campaignData?.items ?? []), [data, campaignData]);
  const shown = useMemo(() => matching(items, filters), [items, filters]);
  const loading = state.status === 'loading' || campaignState.status === 'loading';
  const emailEnabled = campaignData?.emailEnabled ?? false;
  const abilities: CalendarAbilities = {
    posts: { canCreate, canPublish },
    campaigns: { canCreate: writesCampaigns, canSchedule: schedulesCampaigns, emailEnabled },
  };
  const days = useMemo(() => byDay(shown), [shown]);

  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dragged, setDragged] = useState<CalendarEntry | null>(null);
  const [creating, setCreating] = useState<{ day: string; hour?: number } | null>(null);
  /** The day (and hour) or the entry whose menu is open. */
  const [menu, setMenu] = useState<{ day: string; hour?: number } | { id: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const [moving, setMoving] = useState<CalendarEntry | null>(null);
  const [deleting, setDeleting] = useState<CalendarEntry | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const dragging: Dragging = {
    canDrag: (item) => busyId === null && canDrag(item, abilities),
    start: setDragged,
    end: () => setDragged(null),
  };

  const messageFor = (item: CalendarEntry, error: unknown) => (isCampaign(item) ? messageForCampaignError(error) : messageForContentError(error));

  /** Sets a new time: a draft's planned date, or the schedule of one that is waiting. Answers whether it worked. */
  async function move(item: CalendarEntry, at: string, report: (message: string) => void): Promise<boolean> {
    const kind = moveKindOf(item, abilities);
    if (!kind) {
      return false;
    }
    setBusyId(item.id);
    setProblem(null);
    setNotice(null);
    try {
      if (isCampaign(item)) {
        await (kind === 'plan' ? campaignApi.setPlannedDate(item.id, at) : campaignApi.reschedule(item.id, at));
      } else {
        await (kind === 'plan' ? content.setPlannedDate(item.id, at) : content.schedule(item.id, at));
      }
      setNotice(`“${itemTitle(item)}” moved to ${shortDayLabel(dayKey(new Date(at)))}, ${timeLabel(at)}.`);
      reload();
      return true;
    } catch (error) {
      report(messageFor(item, error));
      // It may have changed since it was read (published, or moved by someone else).
      reload();
      return false;
    } finally {
      setBusyId(null);
    }
  }

  function onDrop(day: string, hour?: number) {
    const item = dragged;
    setDragged(null);
    if (!item) {
      return;
    }
    const at = droppedAt(item, day, hour);
    if (at === new Date(item.at).toISOString()) {
      return;
    }
    if (new Date(at).getTime() <= Date.now() + 60_000) {
      setNotice(null);
      setProblem('Choose a time in the future.');
      return;
    }
    void move(item, at, setProblem);
  }

  async function run(item: CalendarEntry, work: () => Promise<string>) {
    setBusyId(item.id);
    setProblem(null);
    setNotice(null);
    try {
      setNotice(await work());
      reload();
    } catch (error) {
      setProblem(messageFor(item, error));
    } finally {
      setBusyId(null);
    }
  }

  function onAction(action: PanelAction, item: CalendarEntry) {
    const name = `“${itemTitle(item)}”`;
    setDialogError(null);
    if (action === 'move') {
      setMoving(item);
    } else if (action === 'delete') {
      setDeleting(item);
    } else if (action === 'unschedule') {
      void run(item, async () => {
        await (isCampaign(item) ? campaignApi.unschedule(item.id) : content.unschedule(item.id));
        return isCampaign(item) && item.status === 'publishing'
          ? `Sending ${name} was stopped. It is a draft again.`
          : `${name} was taken back to a draft.`;
      });
    } else if (isCampaign(item)) {
      void run(item, async () => {
        const copy = await campaignApi.duplicate(item.id);
        if (new Date(item.at).getTime() > Date.now() + 60_000) {
          await campaignApi.setPlannedDate(copy.id, item.at);
          return `A copy of ${name} was made as a draft on the same day.`;
        }
        navigate(`/campaigns/${copy.id}`, { state: { campaign: copy, notice: 'A copy was made as a draft.' } satisfies CampaignHandOver });
        return 'A copy was made as a draft.';
      });
    } else {
      void run(item, async () => {
        const copy = await content.duplicate(item.id);
        // The copy goes beside the original while that time is still to come; otherwise it has no date, and is opened instead.
        if (new Date(item.at).getTime() > Date.now() + 60_000) {
          await content.setPlannedDate(copy.id, item.at);
          return `A copy of ${name} was made as a draft on the same day.`;
        }
        navigate(`/content-studio/${copy.id}`, { state: { notice: 'A copy was made as a draft.' } });
        return 'A copy was made as a draft.';
      });
    }
  }

  async function confirmDelete(item: CalendarEntry) {
    setBusyId(item.id);
    setDialogError(null);
    try {
      await (isCampaign(item) ? campaignApi.remove(item.id) : content.remove(item.id));
      setDeleting(null);
      setNotice(isCampaign(item) ? 'The campaign was deleted.' : 'The post was deleted.');
      reload();
    } catch (error) {
      setDialogError(messageFor(item, error));
    } finally {
      setBusyId(null);
    }
  }

  const step = (direction: 1 | -1) =>
    change({ date: view === 'month' ? addMonths(date, direction) : addDays(date, direction * (view === 'week' ? 7 : 1)) });

  /** Selects the day a menu was opened on, unless that would turn the page to another month and take the menu with it. */
  function selectForMenu(day: string) {
    if (day !== date && sameMonth(day, date)) {
      change({ date: day });
    }
  }

  const context: Contexts = {
    openDay: (day, hour) => {
      // Nothing to offer someone who may only look: the browser's own menu shows.
      if (!canCreate && !writesCampaigns) {
        return false;
      }
      selectForMenu(day);
      setMenu({ day, hour });
      return true;
    },
    openItem: (item) => {
      selectForMenu(dayOf(item));
      setMenu({ id: item.id });
      return true;
    },
    dayMenu: (day, hour) => (menu && 'day' in menu && menu.day === day && menu.hour === hour ? dayMenu(day, hour) : null),
    itemMenu: (item) => (menu && 'id' in menu && menu.id === item.id ? itemMenu(item) : null),
  };

  /** What can be started on a day. Nothing can be scheduled on a day that is over. */
  function dayMenu(day: string, hour?: number) {
    const over = day < today;
    const choices: MenuChoice[] = [];
    if (canCreate) {
      choices.push({ label: 'Post', icon: <EventKindIcon kind="post" />, disabled: over, onChoose: () => setCreating({ day, hour }) });
    }
    if (writesCampaigns) {
      choices.push({
        label: 'Email Campaign',
        icon: <EventKindIcon kind="campaign" />,
        disabled: over || !createCampaign,
        onChoose: () => createCampaign?.(day, hour),
      });
    }
    return (
      <ContextMenu
        label="Create Action"
        heading={`Create on ${shortDayLabel(day)}`}
        note={over ? 'This day is over.' : writesCampaigns && !createCampaign ? 'Email is not enabled for your organization.' : undefined}
        choices={choices}
        onClose={closeMenu}
      />
    );
  }

  /** What can be done with one entry: look at it, copy it, take it off the schedule or delete it, as this person may. */
  function itemMenu(item: CalendarEntry) {
    const allowed = actionsOf(item, abilities);
    const idle = busyId === null;
    const choices: MenuChoice[] = [
      {
        label: 'Details',
        icon: <UiIcon name="eye" />,
        onChoose: () => navigate(isCampaign(item) ? `/campaigns/${item.id}` : `/content-studio/${item.id}`),
      },
    ];
    if (allowed.includes('duplicate')) {
      choices.push({ label: 'Duplicate', icon: <UiIcon name="copy" />, disabled: !idle, onChoose: () => onAction('duplicate', item) });
    }
    if (allowed.includes('unschedule')) {
      choices.push({
        label: cancelLabel(item, 'Cancel schedule'),
        icon: <UiIcon name="undo" />,
        disabled: !idle,
        onChoose: () => onAction('unschedule', item),
      });
    }
    if (allowed.includes('delete')) {
      choices.push({ label: 'Delete', icon: <UiIcon name="trash" />, danger: true, disabled: !idle, onChoose: () => onAction('delete', item) });
    }
    return <ContextMenu label={`Actions for ${itemTitle(item)}`} heading={itemTitle(item)} choices={choices} onClose={closeMenu} />;
  }

  const viewProps: ViewProps = {
    context,
    date,
    today,
    days,
    onSelect: (day) => {
      if (day !== date) {
        change({ date: day });
      }
    },
    dragging,
    active: dragged !== null,
    onDrop,
  };

  const heading = view === 'month' ? monthLabel(date) : view === 'week' ? weekLabel(date) : longDayLabel(date);
  const workspaceName = (id: string) => (isCreator ? null : (workspaces.find((workspace) => workspace.id === id)?.name ?? null));
  const wordOne = words.one.charAt(0).toUpperCase() + words.one.slice(1);

  /** The campaign editor, starting on a day (today when that day is over) at the hour asked for, otherwise 09:00 or the next one. */
  function newCampaign(day: string, hour?: number) {
    const start = day < today ? today : day;
    const search = new URLSearchParams({ date: start, time: startTime(start, new Date(), start === day ? hour : undefined) });
    if (filters.workspaceId) {
      search.set('workspace', filters.workspaceId);
    }
    navigate(`/campaigns/new?${search}`);
  }
  const createCampaign = writesCampaigns && emailEnabled ? newCampaign : null;

  return (
    <div className="studio-wide calendar-page">
      <header className="studio-header">
        <span className="studio-mark" aria-hidden="true">
          <Icon name="calendar" />
        </span>
        <div className="studio-heading">
          <PageTitle documentTitle="Calendar">Content Calendar</PageTitle>
          <p className="muted">{seesCampaigns ? 'Plan and schedule your posts and email campaigns.' : 'Plan and schedule your posts.'}</p>
        </div>
        <div className="cal-switch" role="group" aria-label="View">
          {VIEWS.map((entry) => (
            <button key={entry.value} type="button" className="button" aria-pressed={view === entry.value} onClick={() => change({ view: entry.value })}>
              {entry.label}
            </button>
          ))}
        </div>
        <div className="cal-arrows">
          <button type="button" className="button button-icon" aria-label={`Previous ${stepWords[view]}`} onClick={() => step(-1)}>
            <UiIcon name="chevronLeft" />
          </button>
          <button type="button" className="button button-icon" aria-label={`Next ${stepWords[view]}`} onClick={() => step(1)}>
            <UiIcon name="chevronRight" />
          </button>
          <button type="button" className="button" onClick={() => change({ date: today })}>
            Today
          </button>
        </div>
        {canCreate || writesCampaigns ? (
          <CreateEventMenu
            onCreatePost={canCreate ? () => setCreating({ day: date }) : undefined}
            onCreateCampaign={createCampaign ? () => createCampaign(date) : undefined}
          />
        ) : null}
      </header>

      <CalendarFilterBar
        filters={filters}
        onChange={change}
        onReset={() => change({ workspaceId: '', platforms: [], type: '', statuses: [] })}
        rules={meta.status === 'ready' ? meta.rules : []}
        workspaces={workspaces}
        workspaceWords={isCreator ? null : words}
        campaigns={seesCampaigns}
      />

      <div aria-live="polite">
        {notice ? (
          <div className="notice notice-success" role="status">
            <p>{notice}</p>
            <button className="button button-quiet" type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
        {problem ? <ErrorNotice message={problem} /> : null}
        {state.status === 'error' ? (
          <ErrorNotice message={messageForContentLoadError(state.error, 'The calendar')}>
            <button className="button" type="button" onClick={reload}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}
        {campaignState.status === 'error' ? (
          <ErrorNotice message={messageForCampaignLoadError(campaignState.error)}>
            <button className="button" type="button" onClick={reloadCampaigns}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}
        {data?.truncated || campaignData?.truncated ? (
          <p className="notice">There is more than the calendar can show at once. Choose a {words.one} to see all of it.</p>
        ) : null}
        {state.status === 'loading' && !data ? <Loading text="Loading the calendar…" /> : null}
      </div>

      {state.status !== 'error' ? (
        <div className="cal-layout" aria-busy={loading}>
          <section className={`card cal-main${loading && data ? ' is-refreshing' : ''}`} aria-label="Calendar">
            <MonthPicker title={heading} date={date} onDate={(day) => change({ date: day })} />
            {view === 'month' ? <MonthView {...viewProps} /> : view === 'week' ? <WeekView {...viewProps} /> : <DayView {...viewProps} />}
          </section>
          <div className="cal-side">
            <DayPanel
              date={date}
              items={days.get(date) ?? []}
              abilities={abilities}
              busyId={busyId}
              workspaceName={workspaceName}
              canAdd={canCreate && date >= today}
              onDate={(day) => change({ date: day })}
              onAction={onAction}
              onAdd={() => setCreating({ day: date })}
            />
            <QuickStats date={date} items={items} rules={meta.status === 'ready' ? meta.rules : []} campaigns={seesCampaigns} />
          </div>
        </div>
      ) : null}

      {creating ? (
        <CreateEventDialog
          day={creating.day}
          hour={creating.hour}
          workspaces={workspaces}
          workspaceWord={wordOne}
          chooseWorkspace={!isCreator}
          initialWorkspaceId={filters.workspaceId}
          meta={meta}
          onSaved={(message, day) => {
            setCreating(null);
            setProblem(null);
            setNotice(message);
            change({ date: day });
            reload();
          }}
          onOpenEditor={(id) => navigate(`/content-studio/${id}`)}
          onCreateCampaign={createCampaign ? () => createCampaign(creating.day, creating.hour) : undefined}
          onClose={(saved) => {
            setCreating(null);
            if (saved) {
              reload();
            }
          }}
        />
      ) : null}

      {moving ? (
        <MoveDialog
          item={moving}
          kind={moveKindOf(moving, abilities) ?? 'plan'}
          busy={busyId === moving.id}
          error={dialogError}
          onMove={async (at) => {
            setDialogError(null);
            if (await move(moving, at, setDialogError)) {
              setMoving(null);
              change({ date: dayKey(new Date(at)) });
            }
          }}
          onClose={() => setMoving(null)}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title={isCampaign(deleting) ? 'Delete this campaign?' : 'Delete this post?'}
          confirmLabel="Delete"
          danger
          busy={busyId === deleting.id}
          error={dialogError}
          onConfirm={() => void confirmDelete(deleting)}
          onCancel={() => setDeleting(null)}
        >
          <p>
            <strong>{itemTitle(deleting)}</strong>{' '}
            {isCampaign(deleting)
              ? 'will be deleted for good. This cannot be undone.'
              : 'will be deleted for good, with its hashtags, platforms and history. This cannot be undone.'}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
