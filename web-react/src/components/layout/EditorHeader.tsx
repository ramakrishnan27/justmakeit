import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '@/components/icons/Icon';
import { PageTitle } from '@/components/ui/PageTitle';

/** Where the thing being edited stands: never saved, changed since the last save, or as the server holds it. */
export type SaveState = 'new' | 'dirty' | 'saved';

const SAVE_STATE_WORDS: Record<SaveState, string> = {
  new: 'Not saved yet',
  dirty: 'Unsaved changes',
  saved: 'Saved',
};

/**
 * The top of an editor: where you came from, the name being typed as the title (with the state of the save beside it), the switch
 * between the ways of editing in the middle, and the page's actions on the right.
 */
export function EditorHeader({
  back,
  context,
  title,
  documentTitle,
  state,
  status,
  center,
  actions,
  actionsLabel,
  fixedActions = false,
}: {
  back: { to: string; label: string };
  /** Said after the way back: the product or client the work belongs to. */
  context?: string;
  title: string;
  documentTitle: string;
  state: SaveState;
  /** The status of the thing itself ("Draft", "Scheduled"), said before the state of the save. */
  status?: string;
  center?: ReactNode;
  actions: ReactNode;
  actionsLabel: string;
  /** On a phone the actions stay at the bottom of the screen. */
  fixedActions?: boolean;
}) {
  return (
    <header className="composer-header">
      <span className="studio-mark" aria-hidden="true">
        <Icon name="mail" />
      </span>
      <div className="composer-heading">
        <p className="composer-crumb muted small">
          <Link to={back.to} aria-label={`Back to ${back.label.charAt(0).toLowerCase()}${back.label.slice(1)}`}>
            {back.label}
          </Link>
          {context ? <span>/ {context}</span> : null}
        </p>
        <div className="composer-title">
          <PageTitle documentTitle={documentTitle}>{title}</PageTitle>
          <span className="composer-state" data-state={state}>
            {status ? `${status} • ${SAVE_STATE_WORDS[state]}` : SAVE_STATE_WORDS[state]}
          </span>
        </div>
      </div>
      {center ? <div className="composer-center">{center}</div> : null}
      <div className={fixedActions ? 'composer-actions composer-actions-fixed' : 'composer-actions'} role="group" aria-label={actionsLabel}>
        {actions}
      </div>
    </header>
  );
}
