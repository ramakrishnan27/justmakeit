import type { ReactNode } from 'react';
import { Icon } from '@/components/icons/Icon';
import { PageTitle } from '@/components/ui/PageTitle';

/** The top of Content Studio's list: the title, a line about it, and the page's button. */
export function StudioHeader({ action }: { action?: ReactNode }) {
  return (
    <header className="studio-header">
      <span className="studio-mark" aria-hidden="true">
        <Icon name="edit" />
      </span>
      <div className="studio-heading">
        <PageTitle documentTitle="Content Studio">Content Studio</PageTitle>
        <p className="muted">Manage all your content in one place — create, organize and track performance.</p>
      </div>
      {action}
    </header>
  );
}
