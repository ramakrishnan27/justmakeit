import { useCallback, useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { CampaignLog, CampaignLogItem } from '@/api/campaigns';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { UiIcon } from '@/components/icons/UiIcon';
import { Badge } from '@/components/ui/Badge';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { Pager } from '@/components/ui/Pager';
import { ForbiddenPage } from '@/features/errors/StatusPages';
import { fromLocalInput } from '@/features/content/localTime';
import {
  campaignStatusLabel,
  campaignStatusTone,
  deliveryError,
  deliveryStatus,
  LOG_ACTIVITY_FILTERS,
  LOG_STATUS_FILTERS,
  sendProblemText,
  trackingNote,
} from '@/lib/campaigns';
import { formatDate, formatNumber } from '@/lib/format';
import { messageForCampaignLoadError } from '@/lib/messages';
import { useDebounced } from '@/lib/uiHooks';
import { CampaignHeader } from './CampaignHeader';
import { useCampaignsApi } from './hooks';

/**
 * /campaigns/:id/log. It names the recipients, so besides campaigns.view (the route) it needs contacts.view: without it the report
 * is not mounted and nothing is asked for.
 */
export default function CampaignLogPage() {
  const canSeeContacts = useCan({ permission: PERMISSIONS.contactsView });
  const { id = '' } = useParams();
  return canSeeContacts ? <Report key={id} id={id} /> : <ForbiddenPage />;
}

type State =
  | { status: 'loading'; previous: CampaignLog | null }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; log: CampaignLog };

const when = (value: string | null) => (value ? formatDate(value, { withTime: true }) : null);

/** The start of a chosen day on the person's own clock, `days` later. */
function dayStart(day: string, days = 0): string | undefined {
  const start = fromLocalInput(`${day}T00:00`);
  if (!start) {
    return undefined;
  }
  const date = new Date(start);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

const isDay = (value: string | null): value is string => value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** One campaign's report: the numbers of the whole campaign, its links, and the recipients narrowed by what is chosen. */
function Report({ id }: { id: string }) {
  const api = useCampaignsApi();
  const [params, setParams] = useSearchParams();

  const status = LOG_STATUS_FILTERS.some((entry) => entry.value === params.get('status')) ? (params.get('status') as string) : '';
  const activity = LOG_ACTIVITY_FILTERS.some((entry) => entry.value === params.get('activity')) ? (params.get('activity') as string) : '';
  const q = (params.get('q') ?? '').slice(0, 200);
  const fromParam = params.get('from');
  const toParam = params.get('to');
  const from = isDay(fromParam) ? fromParam : '';
  const to = isDay(toParam) ? toParam : '';
  const pageNumber = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  const backwards = from !== '' && to !== '' && from > to;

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
    if (backwards) {
      return;
    }
    let active = true;
    setState((current) => ({ status: 'loading', previous: current.status === 'ready' ? current.log : null }));
    api
      .log(id, {
        status: status || undefined,
        activity: activity || undefined,
        search: q || undefined,
        from: from ? dayStart(from) : undefined,
        // The last day is included: everything before the day after it.
        to: to ? dayStart(to, 1) : undefined,
        page: pageNumber,
      })
      .then(
        (log) => active && setState({ status: 'ready', log }),
        (error: unknown) => active && setState({ status: 'error', error }),
      );
    return () => {
      active = false;
    };
  }, [api, id, status, activity, q, from, to, pageNumber, backwards, attempt]);

  const log = state.status === 'ready' ? state.log : state.status === 'loading' ? state.previous : null;
  const narrowed = Boolean(status || activity || q || from || to);

  return (
    <div className="studio-wide">
      <CampaignHeader
        title="Campaign Log"
        intro={log ? `${log.name} — ${log.subject}` : 'What was sent, and what the recipients did.'}
        action={
          <div className="log-actions">
            <Link className="button" to="/campaigns">
              ← Back to Campaigns
            </Link>
            <button className="button" type="button" disabled={state.status === 'loading'} onClick={() => setAttempt((count) => count + 1)}>
              Refresh
            </button>
          </div>
        }
      />

      <div aria-live="polite" aria-busy={state.status === 'loading'}>
        {state.status === 'error' ? (
          <ErrorNotice message={messageForCampaignLoadError(state.error, 'The log')}>
            <button className="button" type="button" onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}
        {state.status === 'loading' && !log ? <Loading text="Loading the log…" /> : null}
      </div>

      {log && state.status !== 'error' ? (
        <>
          <Summary log={log} />
          <Links log={log} />

          <section aria-labelledby="log-recipients-title">
            <h2 id="log-recipients-title">Recipients</h2>
            <div className="content-filters log-filters" role="search" aria-label="Filter recipients">
              <div className="filter">
                <label className="visually-hidden" htmlFor="log-status">
                  Delivery status
                </label>
                <select id="log-status" value={status} onChange={(event) => change({ status: event.target.value })}>
                  <option value="">Any delivery status</option>
                  {LOG_STATUS_FILTERS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="filter">
                <label className="visually-hidden" htmlFor="log-activity">
                  Activity
                </label>
                <select id="log-activity" value={activity} onChange={(event) => change({ activity: event.target.value })}>
                  <option value="">Any activity</option>
                  {LOG_ACTIVITY_FILTERS.map((entry) => (
                    <option key={entry.value} value={entry.value}>
                      {entry.label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="filter log-date">
                <span>Sent from</span>
                <input type="date" value={from} onChange={(event) => change({ from: event.target.value })} />
              </label>
              <label className="filter log-date">
                <span>Sent to</span>
                <input type="date" value={to} onChange={(event) => change({ to: event.target.value })} />
              </label>
              <div className="search filter-search">
                <span className="search-icon">
                  <UiIcon name="search" />
                </span>
                <input
                  type="search"
                  name="search"
                  aria-label="Search recipients"
                  placeholder="Search name or email…"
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
                  change({ status: '', activity: '', q: '', from: '', to: '' });
                }}
              >
                Reset
              </button>
            </div>
            {backwards ? <p className="notice notice-error" role="alert">The “from” day is after the “to” day.</p> : null}

            {log.items.length === 0 ? (
              <div className="notice content-empty">
                <p>{narrowed ? 'No recipients match what you chose.' : 'Nothing has been sent yet.'}</p>
              </div>
            ) : (
              <>
                <table className="log-table" aria-label="Recipients">
                  <thead>
                    <tr>
                      <th scope="col">Recipient</th>
                      <th scope="col">Delivery</th>
                      <th scope="col">Opens</th>
                      <th scope="col">Clicks</th>
                      <th scope="col">Unsubscribed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {log.items.map((item) => (
                      <Recipient key={item.id} item={item} />
                    ))}
                  </tbody>
                </table>
                <Pager
                  label="Recipient pages"
                  page={log.page}
                  pageSize={log.pageSize}
                  totalCount={log.totalCount}
                  totalPages={log.totalPages}
                  onPage={(next) => change({ page: String(next) })}
                />
              </>
            )}
          </section>

          <p className="muted small log-footnote">
            “Sent” means the mail server accepted the email; one that bounces back later is not shown here. Opens are approximate: some
            mail apps block the picture that reports them, others load it by themselves, and security scanners may follow links.
          </p>
        </>
      ) : null}
    </div>
  );
}

function Summary({ log }: { log: CampaignLog }) {
  const { summary } = log;
  const known = summary.tracked > 0;
  const note = trackingNote(log);
  const tiles: Array<[string, string, string?]> = [
    ['Recipients', formatNumber(summary.recipients)],
    ['Sent', formatNumber(summary.sent)],
    ['Failed', formatNumber(summary.failed)],
    ['Not sent yet', formatNumber(summary.waiting)],
    ['Skipped', formatNumber(summary.skipped)],
    ['Opened', known ? formatNumber(summary.opened) : '–', known ? `of ${formatNumber(summary.tracked)} tracked` : 'Not tracked'],
    ['Clicked', known ? formatNumber(summary.clicked) : '–', known ? `of ${formatNumber(summary.tracked)} tracked` : 'Not tracked'],
    ['Unsubscribed', formatNumber(summary.unsubscribed)],
  ];

  return (
    <section aria-labelledby="log-summary-title">
      <h2 id="log-summary-title" className="visually-hidden">
        Summary
      </h2>
      <p className="log-status">
        <Badge tone={campaignStatusTone(log.status)}>{campaignStatusLabel(log.status)}</Badge>
        {log.scheduledAt ? <span className="muted">Scheduled for {when(log.scheduledAt)}</span> : null}
        {log.send?.problem ? <span>{sendProblemText(log.send.problem)}</span> : null}
      </p>
      {note ? (
        <div className="notice" role="note">
          <p>{note}</p>
        </div>
      ) : null}
      <dl className="stats log-stats">
        {tiles.map(([label, value, hint]) => (
          <div className="stat" key={label}>
            <dt className="stat-label">{label}</dt>
            <dd className="stat-value">{value}</dd>
            {hint ? <dd className="stat-note">{hint}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}

function Links({ log }: { log: CampaignLog }) {
  if (log.links.length === 0 || log.summary.tracked === 0) {
    return null;
  }
  return (
    <section aria-labelledby="log-links-title">
      <h2 id="log-links-title">Links</h2>
      <ul className="log-links">
        {log.links.map((link) => (
          <li key={link.url}>
            {/* Shown as text: the report is not a place to follow a campaign's links from. */}
            <span className="log-url">{link.url}</span>
            <span className="muted">
              {formatNumber(link.clicks)} {link.clicks === 1 ? 'click' : 'clicks'} · {formatNumber(link.recipients)}{' '}
              {link.recipients === 1 ? 'person' : 'people'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Recipient({ item }: { item: CampaignLogItem }) {
  const delivery = deliveryStatus(item.status);
  return (
    <tr>
      <td data-label="Recipient">
        <strong>{item.name}</strong>
        <span className="log-line">{item.email}</span>
      </td>
      <td data-label="Delivery">
        <Badge tone={delivery.tone}>{delivery.label}</Badge>
        {item.sentAt ? <span className="log-line">{when(item.sentAt)}</span> : null}
        {item.error ? <span className="log-line">{deliveryError(item.error)}</span> : null}
      </td>
      <td data-label="Opens">
        <Activity item={item} count={item.opens} first={item.firstOpenedAt} last={item.lastOpenedAt} none="Not opened" />
      </td>
      <td data-label="Clicks">
        <Activity item={item} count={item.clicks} first={item.firstClickedAt} last={item.lastClickedAt} none="No clicks" />
      </td>
      <td data-label="Unsubscribed">{when(item.unsubscribedAt) ?? <span className="muted">No</span>}</td>
    </tr>
  );
}

function Activity({
  item,
  count,
  first,
  last,
  none,
}: {
  item: CampaignLogItem;
  count: number;
  first: string | null;
  last: string | null;
  none: string;
}) {
  if (count === 0) {
    // Zero says something only about an email that was sent with tracking in it.
    return <span className="muted">{item.status !== 'sent' ? '–' : item.tracked ? none : 'Not tracked'}</span>;
  }
  return (
    <>
      <strong>{formatNumber(count)}</strong>
      <span className="log-line">First {when(first)}</span>
      {count > 1 ? <span className="log-line">Last {when(last)}</span> : null}
    </>
  );
}
