import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AudienceOptions, AudienceValue, CampaignAudience } from '@/api/campaigns';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { everyone, hasValue, isEveryone, toggleAudienceValue } from '@/lib/campaigns';
import { formatNumber } from '@/lib/format';
import { messageForCampaignLoadError } from '@/lib/messages';
import { useDebounced } from '@/lib/uiHooks';
import { useCampaignsApi } from './hooks';

type Tab = 'contacts' | 'segments' | 'groups';

/**
 * "Select Audience": who of one product's or client's contacts the campaign is for. All active contacts, or narrowed by location
 * (Segments) and by the product and client names of the uploaded file. The count of who is reached is asked of the server, which is
 * the one definition of it. Only counts and group names are shown here, never a person.
 */
export function AudiencePanel({
  workspaceId,
  audience,
  disabled,
  onChange,
  onCount,
}: {
  workspaceId: string;
  audience: CampaignAudience;
  disabled: boolean;
  onChange: (audience: CampaignAudience) => void;
  /** The number of recipients, or null while it is being counted. */
  onCount: (count: number | null) => void;
}) {
  const api = useCampaignsApi();
  const canSeeContacts = useCan({ permission: PERMISSIONS.contactsView });
  const [tab, setTab] = useState<Tab>('contacts');
  const [filter, setFilter] = useState('');
  const [options, setOptions] = useState<AudienceOptions | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setOptions(null);
    setError(null);
    api.audience(workspaceId).then(
      (found) => active && setOptions(found),
      (failure: unknown) => active && setError(failure),
    );
    return () => {
      active = false;
    };
  }, [api, workspaceId, attempt]);

  const wanted = JSON.stringify([workspaceId, audience]);
  const settled = useDebounced(wanted, 250);
  useEffect(() => {
    let active = true;
    const [workspace, chosen] = JSON.parse(settled) as [string, CampaignAudience];
    setCount(null);
    onCount(null);
    api.countAudience(workspace, chosen).then(
      (answer) => {
        if (active) {
          setCount(answer.recipients);
          onCount(answer.recipients);
        }
      },
      (failure: unknown) => active && setError(failure),
    );
    return () => {
      active = false;
    };
    // `onCount` is the page's setter: it does not change what is counted.
  }, [api, settled, attempt]);

  function group(title: string, list: keyof CampaignAudience, values: readonly AudienceValue[]) {
    // A value chosen earlier that no active contact has any more is still shown, so it can be taken off.
    const missing = audience[list]
      .filter((chosen) => !values.some((entry) => hasValue([chosen], entry.value)))
      .map((value) => ({ value, contacts: 0 }));
    const shown = [...missing, ...values].filter((entry) => entry.value.toLowerCase().includes(filter.trim().toLowerCase()));
    return (
      <fieldset className="audience-group">
        <legend>{title}</legend>
        {shown.length === 0 ? <p className="muted small">None.</p> : null}
        <ul>
          {shown.map((entry) => (
            <li key={entry.value}>
              <label className="audience-row">
                <input
                  type="checkbox"
                  checked={hasValue(audience[list], entry.value)}
                  disabled={disabled}
                  onChange={() => onChange(toggleAudienceValue(audience, list, entry.value))}
                />
                <span className="audience-name">{entry.value}</span>
                <span className="audience-count">{formatNumber(entry.contacts)}</span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
    );
  }

  if (error !== null) {
    return (
      <ErrorNotice message={messageForCampaignLoadError(error, 'The audience')}>
        <button className="button" type="button" onClick={() => setAttempt((value) => value + 1)}>
          Try again
        </button>
      </ErrorNotice>
    );
  }
  if (options === null) {
    return <Loading text="Loading the audience…" />;
  }

  const share = count !== null && options.reachable > 0 ? Math.round((count / options.reachable) * 100) : 0;
  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'contacts', label: 'Contacts' },
    { value: 'segments', label: 'Segments' },
    { value: 'groups', label: 'Products/Clients' },
  ];

  return (
    <div className="audience">
      <div className="audience-choices">
        <div className="device-toggle audience-tabs" role="group" aria-label="Choose the audience by">
          {tabs.map((entry) => (
            <button key={entry.value} type="button" aria-pressed={tab === entry.value} onClick={() => setTab(entry.value)}>
              {entry.label}
            </button>
          ))}
        </div>

        {tab === 'contacts' ? (
          <ul className="audience-all">
            <li>
              <label className="audience-row">
                <input
                  type="checkbox"
                  checked={isEveryone(audience)}
                  disabled={disabled || isEveryone(audience)}
                  onChange={() => onChange(everyone())}
                />
                <span className="audience-name">All active contacts</span>
                <span className="audience-count">{formatNumber(options.reachable)}</span>
              </label>
            </li>
            {!isEveryone(audience) ? <li className="muted small">Narrowed by what you ticked. Tick “All active contacts” to clear it.</li> : null}
          </ul>
        ) : (
          <>
            <input
              type="search"
              aria-label="Search the list"
              placeholder="Search…"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
            {tab === 'segments' ? (
              group('Location', 'locations', options.locations)
            ) : (
              <>
                {group('Product name', 'productNames', options.productNames)}
                {group('Client name', 'clientNames', options.clientNames)}
              </>
            )}
          </>
        )}
      </div>

      <div className="audience-summary" role="status">
        <span className="audience-summary-icon" aria-hidden="true">
          <Icon name="users" />
        </span>
        <span className="small">Selected Contacts</span>
        <strong className="audience-number">{count === null ? '…' : formatNumber(count)}</strong>
        <span className="muted small">{count === null ? 'Counting' : `≈ ${share}% of reachable`}</span>
        {canSeeContacts ? (
          <Link className="small" to={`/campaigns/contacts?workspace=${workspaceId}`}>
            View Details →
          </Link>
        ) : null}
      </div>

      {options.totalContacts === 0 ? (
        <p className="notice audience-none">
          No contacts have been uploaded here yet.
          {canSeeContacts ? (
            <>
              {' '}
              <Link to={`/campaigns/contacts?workspace=${workspaceId}`}>Upload contacts</Link>
            </>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
