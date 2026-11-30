import { Link } from 'react-router-dom';
import { CONTENT_TYPES, EMAIL_LIST_TYPE } from '@/api/content';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { formatNumber } from '@/lib/format';
import { ContentTypeIcon } from './icons';
import { searchFromFilters, type ListFilters } from './listFilters';

/**
 * The kinds of content as tabs with their counts ("Social Posts (10)"). Each is a link to the same list with that kind chosen, so the
 * choice is in the address. The counts come from the server under every filter except the kind, so they stay while a tab is open.
 * Email templates are listed beside the posts, with a tab of their own for those who may see them.
 */
export function ContentTabs({ filters, counts }: { filters: ListFilters; counts: Record<string, number> | null }) {
  const canSeeEmail = useCan({ permission: PERMISSIONS.emailTemplatesView });
  const tabs = [
    { value: '', label: 'All Content' },
    ...CONTENT_TYPES.map((type) => ({ value: type.value as string, label: type.plural as string })),
    ...(canSeeEmail ? [{ value: EMAIL_LIST_TYPE, label: 'Email Templates' }] : []),
  ];

  // An email template has no status and goes to no platform, so those filters are left behind on the way to its tab.
  const search = (type: string) =>
    searchFromFilters({ ...filters, type, page: 1, ...(type === EMAIL_LIST_TYPE ? { status: '', platform: '' } : {}) }).toString();

  return (
    <nav className="content-tabs" aria-label="Kind of content">
      <ul>
        {tabs.map((tab) => {
          const count = counts ? counts[tab.value === '' ? 'all' : tab.value] : undefined;
          return (
            <li key={tab.value || 'all'}>
              <Link
                className="content-tab"
                to={{ pathname: '/content-studio', search: search(tab.value) }}
                aria-current={filters.type === tab.value ? 'page' : undefined}
              >
                {tab.value === EMAIL_LIST_TYPE ? <Icon name="mail" /> : null}
                {CONTENT_TYPES.map((type) => (type.value === tab.value ? <ContentTypeIcon key={type.value} type={type.value} /> : null))}
                {tab.label}
                {/* A space between the two, for the name a screen reader reads; the layout ignores it. */}
                {count === undefined ? null : (
                  <>
                    {' '}
                    <span className="content-tab-count">({formatNumber(count)})</span>
                  </>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
