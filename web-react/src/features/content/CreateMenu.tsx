import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CONTENT_TYPES } from '@/api/content';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { UiIcon } from '@/components/icons/UiIcon';
import { useDismiss } from '@/lib/uiHooks';
import { ContentTypeIcon } from './icons';

/**
 * "Create New Content": a button that opens the kinds of content, each a link to the Create page for that kind, and, set apart, an
 * email template (its own editor: an email has a subject and no platforms). Each is offered to those who may make it; with neither
 * there is no button. Escape closes it and gives focus back to the button; so does a press anywhere else.
 */
export function CreateMenu({ workspaceId }: { workspaceId?: string }) {
  const canContent = useCan({ permission: PERMISSIONS.contentStudioCreate });
  const canEmail = useCan({ permission: PERMISSIONS.emailTemplatesManage });
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, anchor, button);

  if (!canContent && !canEmail) {
    return null;
  }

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
        Create New Content
        <UiIcon name="chevron" />
      </button>

      {open ? (
        <ul className="menu-popover menu-popover-end" role="menu" aria-label="Kind of content">
          {canContent
            ? CONTENT_TYPES.map((type) => (
                <li key={type.value} role="none">
                  <Link
                    role="menuitem"
                    className="menu-item"
                    to={`/content-studio/new?type=${type.value}${workspaceId ? `&workspace=${workspaceId}` : ''}`}
                    onClick={close}
                  >
                    <ContentTypeIcon type={type.value} />
                    {type.label}
                  </Link>
                </li>
              ))
            : null}
          {canContent && canEmail ? <li className="menu-separator" role="separator" /> : null}
          {canEmail ? (
            <li role="none">
              <Link role="menuitem" className="menu-item" to={`/content-studio/email/start${workspaceId ? `?workspace=${workspaceId}` : ''}`} onClick={close}>
                <Icon name="mail" />
                Email Template
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
