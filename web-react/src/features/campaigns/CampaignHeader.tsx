import type { ReactNode } from 'react';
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
