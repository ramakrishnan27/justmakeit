import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { PageTitle } from '@/components/ui/PageTitle';

/** The top of the Campaign pages: the mail mark, the title, a line about the page, and its buttons. */
export function CampaignHeader({ title, intro, action }: { title: string; intro: string; action?: ReactNode }) {
  return (
    <header className="studio-header">
      <span className="studio-mark" aria-hidden="true">
        <Icon name="mail" />
      </span>
      <div className="studio-heading">
        <PageTitle documentTitle={title}>{title}</PageTitle>
        <p className="muted">{intro}</p>
      </div>
      {action}
    </header>
  );
}

/** The two lists of the Campaign menu item. The contacts are personal data, so their tab needs contacts.view. */
export function CampaignSections({ current }: { current: 'campaigns' | 'contacts' }) {
  const canSeeContacts = useCan({ permission: PERMISSIONS.contactsView });
  if (!canSeeContacts) {
    return null;
  }
  return (
    <nav className="campaign-sections" aria-label="Campaigns and contacts">
      <Link className="campaign-section" to="/campaigns" aria-current={current === 'campaigns' ? 'page' : undefined}>
        Campaigns
      </Link>
      <Link className="campaign-section" to="/campaigns/contacts" aria-current={current === 'contacts' ? 'page' : undefined}>
        Contacts
      </Link>
    </nav>
  );
}
