import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { CampaignListItem, CampaignPage } from '@/api/campaigns';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { Pager } from '@/components/ui/Pager';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import {
  backToDraftLabel,
  CAMPAIGN_CHANNELS,
  CAMPAIGN_STATUS_FILTERS,
  campaignStatusLabel,
  campaignStatusTone,
  channelLabel,
  isEditableStatus,
  sendCounts,
  engagementText,
  sendProblemText,
} from '@/lib/campaigns';
import { DATE_RANGES, rangeStart } from '@/lib/content';
import { countLabel, formatDate, formatNumber } from '@/lib/format';
import { messageForCampaignError, messageForCampaignLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useDebounced, useDismiss } from '@/lib/uiHooks';
import { useMember } from '@/session/SessionContext';
import { CampaignHeader } from './CampaignHeader';
import { useCampaignsApi } from './hooks';

type State =
  | { status: 'loading'; previous: CampaignPage | null }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; page: CampaignPage };

type RowAction = 'duplicate' | 'unschedule' | 'delete';

/**
 * The campaigns of the organization as one list, laid out as Content Studio's: tabs by kind with counts, filters, and a menu of what
 * can be done to each. Every choice is in the address. Opened only with campaigns.view; the buttons that change things are drawn only
 * for those who may, and the server checks each request again.
 */
/** The line of opens and clicks, broken only between its two halves, never inside one. The text is the same as the helper's. */
function EngagementParts({ text }: { text: string }) {
  const parts = text.split(' · ');
  return (
    <>
      {parts.map((part, index) => (
        <span key={part}>
          {index > 0 ? ' · ' : null}
          <span className="nowrap">{part}</span>
        </span>
      ))}
    </>
  );
}

export default function CampaignsPage() {
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const api = useCampaignsApi();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { state: workspaceState } = useWorkspaces();
  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];
  const canCreate = useCan({ permission: PERMISSIONS.campaignsCreate });
  const canSchedule = useCan({ permission: PERMISSIONS.campaignsSchedule });
  const canSeeLog = useCan({ permission: PERMISSIONS.contactsView });

  const channel = CAMPAIGN_CHANNELS.some((entry) => entry.value === params.get('channel')) ? (params.get('channel') as string) : '';
  const status = CAMPAIGN_STATUS_FILTERS.some((entry) => entry.value === params.get('status')) ? (params.get('status') as string) : '';
  const range = DATE_RANGES.some((entry) => entry.value === params.get('range')) ? (params.get('range') ?? '') : '';
  const workspaceId = params.get('workspace') ?? '';
  const q = (params.get('q') ?? '').slice(0, 200);
  const pageNumber = Math.max(1, Math.floor(Number(params.get('page'))) || 1);

  const change = useCallback(
    (partial: Record<string, string>, replace = false) => {
      const next = new URLSearchParams(params);
      next.delete('page');
      for (const [key, value] of Object.entries(partial)) {
        if (value === '' || (key === 'page' && value === '1')) {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      setParams(next, { replace });
    },
    [params, setParams],
  );

  const [search, setSearch] = useState(q);
  const debounced = useDebounced(search, 300);
  useEffect(() => setSearch(q), [q]);
  useEffect(() => {
    if (debounced.trim() !== q.trim()) {
      change({ q: debounced.trim() }, true);
    }
    // Only when the typing settles: `change` and the address are read then, not watched.
  }, [debounced]);

  const [state, setState] = useState<State>({ status: 'loading', previous: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setState((current) => ({ status: 'loading', previous: current.status === 'ready' ? current.page : null }));
    api
      .list({
        workspaceId: workspaceId || undefined,
        channel: channel || undefined,
        status: status || undefined,
        search: q || undefined,
        from: rangeStart(range),
        page: pageNumber,
      })
      .then(
        (page) => active && setState({ status: 'ready', page }),
        (error: unknown) => active && setState({ status: 'error', error }),
      );
    return () => {
      active = false;
    };
  }, [api, workspaceId, channel, status, q, range, pageNumber, attempt]);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CampaignListItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function act(action: Exclude<RowAction, 'delete'>, campaign: CampaignListItem) {
    setBusyId(campaign.id);
    setProblem(null);
    setNotice(null);
    try {
      if (action === 'duplicate') {
        const copy = await api.duplicate(campaign.id);
        navigate(`/campaigns/${copy.id}`, { state: { campaign: copy, notice: 'A copy was made as a draft.' } });
        return;
      }
      await api.unschedule(campaign.id);
      setNotice(
        campaign.status === 'sending'
          ? `Sending “${campaign.name}” was stopped. It is a draft again.`
          : `“${campaign.name}” was taken back to a draft.`,
      );
      setAttempt((count) => count + 1);
    } catch (error) {
      setProblem(messageForCampaignError(error));
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleting) {
      return;
    }
    setBusyId(deleting.id);
    setDeleteError(null);
    try {
      await api.remove(deleting.id);
      setNotice(`“${deleting.name}” was deleted.`);
      setDeleting(null);
      setAttempt((count) => count + 1);
    } catch (error) {
      setDeleteError(messageForCampaignError(error));
    } finally {
      setBusyId(null);
    }
  }

  const page = state.status === 'ready' ? state.page : state.status === 'loading' ? state.previous : null;
  const narrowed = Boolean(workspaceId || status || range || q);
  const names = useMemo(() => new Map(workspaces.map((workspace) => [workspace.id, workspace.name])), [workspaces]);
  const tabs = [{ value: '', label: 'All Campaigns', available: true }, ...CAMPAIGN_CHANNELS];

  const tabAddress = (value: string) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    if (value) {
      next.set('channel', value);
    } else {
      next.delete('channel');
    }
    return { pathname: '/campaigns', search: next.toString() };
  };

  return (
    <div className="studio-wide">
      <CampaignHeader
        title="Campaigns"
        intro="Create and schedule campaigns for your audience."
        action={canCreate ? <CreateCampaignMenu workspaceId={workspaceId} /> : undefined}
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
      </div>

      <nav className="content-tabs" aria-label="Kind of campaign">
        <ul>
          {tabs.map((tab) => {
            const count = page?.channelCounts[tab.value || 'all'];
            return (
              <li key={tab.value || 'all'}>
                {tab.available ? (
                  <Link className="content-tab" to={tabAddress(tab.value)} aria-current={channel === tab.value ? 'page' : undefined}>
                    {tab.label}
                    {count === undefined ? null : (
                      <>
                        {' '}
                        <span className="content-tab-count">({formatNumber(count)})</span>
                      </>
                    )}
                  </Link>
                ) : (
                  <span className="content-tab content-tab-off" aria-disabled="true">
                    {tab.label} <span className="badge badge-muted">Soon</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      {page && !page.emailEnabled ? (
        <div className="notice" role="status">
          <p>Email is not enabled for your organization, so campaigns can be read but not written or scheduled. Ask the platform administrator.</p>
        </div>
      ) : null}

      <div className="content-filters" role="search" aria-label="Filter campaigns">
        {workspaces.length > 1 ? (
          <div className="filter">
            <label className="visually-hidden" htmlFor="campaign-workspace">
              {words.one}
            </label>
            <select id="campaign-workspace" value={workspaceId} onChange={(event) => change({ workspace: event.target.value })}>
              <option value="">All {words.many.toLowerCase()}</option>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <div className="filter">
          <label className="visually-hidden" htmlFor="campaign-status">
            Status
          </label>
          <select id="campaign-status" value={status} onChange={(event) => change({ status: event.target.value })}>
            <option value="">All Status</option>
            {CAMPAIGN_STATUS_FILTERS.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        <div className="filter">
          <label className="visually-hidden" htmlFor="campaign-range">
            Date range
          </label>
          <select id="campaign-range" value={range} onChange={(event) => change({ range: event.target.value })}>
            {DATE_RANGES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        <div className="search filter-search">
          <span className="search-icon">
            <UiIcon name="search" />
          </span>
          <input
            type="search"
            name="search"
            aria-label="Search campaigns"
            placeholder="Search campaigns…"
            autoComplete="off"
            maxLength={200}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <button
          className="button"
          type="button"
          disabled={!narrowed && search.trim() === ''}
          onClick={() => {
            setSearch('');
            change({ workspace: '', status: '', range: '', q: '' });
          }}
        >
          Reset
        </button>
      </div>

      <div aria-live="polite" aria-busy={state.status === 'loading'}>
        {state.status === 'error' ? (
          <ErrorNotice message={messageForCampaignLoadError(state.error)}>
            <button className="button" type="button" onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}
        {state.status === 'loading' && !page ? <Loading text="Loading campaigns…" /> : null}

        {page && page.items.length === 0 && state.status !== 'error' ? (
          <div className="notice content-empty">
            {narrowed || channel ? (
              <p>No campaigns match what you chose.</p>
            ) : (
              <>
                <p>There are no campaigns yet.</p>
                {canCreate ? <p className="muted">Use “Create Campaign” to write your first one.</p> : null}
              </>
            )}
          </div>
        ) : null}

        {page && page.items.length > 0 && state.status !== 'error' ? (
          <div className={`content-list${state.status === 'loading' ? ' is-refreshing' : ''}`}>
            <table className="content-table campaign-table">
              <caption className="visually-hidden">Campaigns</caption>
              <thead>
                <tr>
                  <th scope="col">Campaign Details</th>
                  <th scope="col">Status</th>
                  <th scope="col">Type</th>
                  <th scope="col">Audience</th>
                  <th scope="col">Created On</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((campaign) => (
                  <tr key={campaign.id}>
                    <td className="cell-details">
                      <span className="content-thumb" aria-hidden="true">
                        <Icon name="mail" />
                      </span>
                      <div className="content-text">
                        <Link className="content-title" to={`/campaigns/${campaign.id}`}>
                          {campaign.name}
                        </Link>
                        <p className="content-excerpt">{campaign.subject}</p>
                        {workspaces.length > 1 && names.has(campaign.workspaceId) ? (
                          <p className="muted small">{names.get(campaign.workspaceId)}</p>
                        ) : null}
                      </div>
                    </td>
                    <td className="cell-status" data-label="Status">
                      <Badge tone={campaignStatusTone(campaign.status)}>{campaignStatusLabel(campaign.status)}</Badge>
                      {campaign.status === 'scheduled' && campaign.scheduledAt ? (
                        <span className="status-detail">{formatDate(campaign.scheduledAt, { withTime: true })}</span>
                      ) : null}
                      {campaign.send && sendCounts(campaign.send) ? <span className="status-detail">{sendCounts(campaign.send)}</span> : null}
                      {campaign.send && engagementText(campaign.send) ? (
                        <span className="status-detail" data-testid="engagement">
                          {canSeeLog ? (
                            <Link className="engagement-link" to={`/campaigns/${campaign.id}/log`}>
                              <EngagementParts text={engagementText(campaign.send) ?? ''} />
                            </Link>
                          ) : (
                            <EngagementParts text={engagementText(campaign.send) ?? ''} />
                          )}
                        </span>
                      ) : null}
                      {campaign.send?.problem ? <span className="status-detail">{sendProblemText(campaign.send.problem)}</span> : null}
                    </td>
                    <td className="cell-platforms" data-label="Type">
                      {channelLabel(campaign.channel)}
                    </td>
                    <td className="cell-stats" data-label="Audience">
                      {countLabel(campaign.recipients, 'recipient')}
                    </td>
                    <td className="cell-created" data-label="Created">
                      <time dateTime={campaign.createdAt}>{formatDate(campaign.createdAt, { withTime: true })}</time>
                    </td>
                    <td className="cell-actions">
                      <CampaignActions
                        campaign={campaign}
                        canCreate={canCreate}
                        canSchedule={canSchedule}
                        canSeeLog={canSeeLog}
                        emailEnabled={page.emailEnabled}
                        busy={busyId === campaign.id}
                        onAction={(action) => {
                          if (action === 'delete') {
                            setDeleteError(null);
                            setDeleting(campaign);
                          } else {
                            void act(action, campaign);
                          }
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager
              label="Campaign pages"
              page={page.page}
              pageSize={page.pageSize}
              totalCount={page.totalCount}
              totalPages={page.totalPages}
              onPage={(next) => change({ page: String(next) })}
            />
          </div>
        ) : null}
      </div>

      {deleting ? (
        <ConfirmDialog
          title="Delete this campaign?"
          confirmLabel="Delete"
          danger
          busy={busyId === deleting.id}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        >
          <p>
            <strong>{deleting.name}</strong> will be deleted for good. This cannot be undone.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** "Create Campaign": the kinds of campaign. Only email can be written so far. */
function CreateCampaignMenu({ workspaceId }: { workspaceId: string }) {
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
        Create Campaign
        <UiIcon name="chevron" />
      </button>
      {open ? (
        <ul className="menu-popover menu-popover-end" role="menu" aria-label="Kind of campaign">
          {CAMPAIGN_CHANNELS.map((entry) => (
            <li key={entry.value} role="none">
              {entry.available ? (
                <Link role="menuitem" className="menu-item" to={`/campaigns/new${workspaceId ? `?workspace=${workspaceId}` : ''}`} onClick={close}>
                  {entry.label} Campaign
                </Link>
              ) : (
                <button role="menuitem" type="button" className="menu-item" disabled>
                  {entry.label} Campaign <span className="badge badge-muted">Soon</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CampaignActions({
  campaign,
  canCreate,
  canSchedule,
  canSeeLog,
  emailEnabled,
  busy,
  onAction,
}: {
  campaign: CampaignListItem;
  canCreate: boolean;
  canSchedule: boolean;
  /** The log names the recipients, so it needs contacts.view. */
  canSeeLog: boolean;
  emailEnabled: boolean;
  busy: boolean;
  onAction: (action: RowAction) => void;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, anchor, button);

  const draft = campaign.status === 'draft';
  const back = backToDraftLabel(campaign.status);
  // A mirror of the server's rules; the server decides again.
  const actions: Array<{ value: RowAction; label: string }> = [
    ...(canCreate && emailEnabled ? [{ value: 'duplicate' as const, label: 'Duplicate' }] : []),
    ...(canSchedule && back ? [{ value: 'unschedule' as const, label: back }] : []),
    ...(canCreate && draft ? [{ value: 'delete' as const, label: 'Delete' }] : []),
  ];

  return (
    <div className="menu-anchor" ref={anchor}>
      <button
        className="button button-icon"
        type="button"
        ref={button}
        aria-label={`Actions for ${campaign.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={() => setOpen((value) => !value)}
      >
        <span aria-hidden="true">•••</span>
      </button>
      {open ? (
        <ul className="menu-popover menu-popover-end" role="menu" aria-label={`Actions for ${campaign.name}`}>
          <li role="none">
            <Link role="menuitem" className="menu-item" to={`/campaigns/${campaign.id}`} onClick={close}>
              {canCreate && isEditableStatus(campaign.status) && emailEnabled ? 'Edit' : 'Open'}
            </Link>
          </li>
          {canSeeLog && campaign.send ? (
            <li role="none">
              <Link role="menuitem" className="menu-item" to={`/campaigns/${campaign.id}/log`} onClick={close}>
                Log
              </Link>
            </li>
          ) : null}
          {actions.map((action) => (
            <li key={action.value} role="none">
              <button
                role="menuitem"
                type="button"
                className={`menu-item${action.value === 'delete' ? ' menu-item-danger' : ''}`}
                onClick={() => {
                  close();
                  onAction(action.value);
                }}
              >
                {action.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
