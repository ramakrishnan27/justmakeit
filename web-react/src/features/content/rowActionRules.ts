// Which actions a listed post offers, for a person with these permissions. The server decides again on every request; this only
// chooses what to show, so nobody is offered a button that can only fail.

import { EMAIL_LIST_TYPE, type ContentStatus, type PostListItem } from '@/api/content';

export type RowAction = 'edit' | 'open' | 'duplicate' | 'unschedule' | 'archive' | 'restore' | 'delete';

export interface Abilities {
  /** Holds contentstudio.create. */
  canCreate: boolean;
  /** Holds contentstudio.publish. */
  canPublish: boolean;
  /** Holds emailtemplates.manage. */
  canManageEmail?: boolean;
  /** Email is enabled for the organization: changing and copying a template need it, deleting does not. */
  emailEnabled?: boolean;
}

/** Where a listed item is opened: a post in the post editor, an email template in the email editor. */
export function itemPath(item: Pick<PostListItem, 'id' | 'contentType'>): string {
  return item.contentType === EMAIL_LIST_TYPE ? `/content-studio/email/${item.id}` : `/content-studio/${item.id}`;
}

/** The statuses in which the content of a post can still be changed. Same as ContentStatusMachine.IsEditable. */
export function isEditable(status: ContentStatus): boolean {
  return status === 'draft' || status === 'scheduled' || status === 'failed';
}

/** The actions for a post in this status, in the order the menu shows them. Always starts with Edit or Open. */
export function availableActions(status: ContentStatus, { canCreate, canPublish }: Abilities): RowAction[] {
  const actions: RowAction[] = [canCreate && isEditable(status) ? 'edit' : 'open'];

  if (canCreate) {
    actions.push('duplicate');
  }
  if (canPublish && status === 'scheduled') {
    actions.push('unschedule');
  }
  if (canPublish && (status === 'draft' || status === 'failed' || status === 'published')) {
    actions.push('archive');
  }
  if (canPublish && status === 'archived') {
    actions.push('restore');
  }
  // A draft is the writer's to delete; anything that went through publishing is the publisher's. A scheduled or published post is never deleted.
  if ((status === 'draft' && canCreate) || ((status === 'failed' || status === 'archived') && canPublish)) {
    actions.push('delete');
  }
  return actions;
}

/** The actions for an email template. */
export function emailActions({ canManageEmail = false, emailEnabled = true }: Abilities): RowAction[] {
  if (!canManageEmail) {
    return ['open'];
  }
  return emailEnabled ? ['edit', 'duplicate', 'delete'] : ['open', 'delete'];
}

/** The actions for a listed item, a post or an email template. */
export function itemActions(item: Pick<PostListItem, 'contentType' | 'status'>, abilities: Abilities): RowAction[] {
  return item.contentType === EMAIL_LIST_TYPE || item.status === 'template' ? emailActions(abilities) : availableActions(item.status, abilities);
}

export const actionLabels: Record<RowAction, string> = {
  edit: 'Edit',
  open: 'Open',
  duplicate: 'Duplicate',
  unschedule: 'Unschedule',
  archive: 'Archive',
  restore: 'Restore',
  delete: 'Delete',
};
