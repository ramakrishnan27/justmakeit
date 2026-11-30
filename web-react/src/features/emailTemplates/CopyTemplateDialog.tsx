import { useCallback, useEffect, useId, useState } from 'react';
import type { Template } from '@/api/content';
import type { Workspace } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { useContentApi } from '@/features/content/hooks';
import { contentTypeLabel } from '@/lib/content';
import { messageForContentLoadError } from '@/lib/messages';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; templates: Template[] };

const excerpt = (text: string) => (text.length > 100 ? `${text.slice(0, 100)}…` : text);

/**
 * Choose one of the saved Content Studio templates to copy into an email: every product's, since the text is copied and nothing stays
 * linked. Needs contentstudio.view, which the button that opens this already asks for.
 */
export function CopyTemplateDialog({
  workspaces,
  onPick,
  onClose,
}: {
  workspaces: readonly Pick<Workspace, 'id' | 'name'>[];
  onPick: (template: Template) => void;
  onClose: () => void;
}) {
  const content = useContentApi();
  const titleId = useId();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    content.templates({}).then(
      (templates) => active && setState({ status: 'ready', templates }),
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
  }, [content, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const nameOf = (id: string) => workspaces.find((workspace) => workspace.id === id)?.name;

  return (
    <Modal titleId={titleId} onClose={onClose}>
      <h2 id={titleId}>Copy from a saved template</h2>
      <p className="muted">Its title becomes the subject and its text the message. Hashtags are left out.</p>

      {state.status === 'loading' ? <Loading text="Loading your templates…" /> : null}
      {state.status === 'error' ? (
        <ErrorNotice message={messageForContentLoadError(state.error, 'Your templates')}>
          <button className="button" type="button" onClick={retry}>
            Try again
          </button>
        </ErrorNotice>
      ) : null}
      {state.status === 'ready' && state.templates.length === 0 ? (
        <p className="muted">You have no saved templates yet. While writing a post, “Save as template” makes one.</p>
      ) : null}
      {state.status === 'ready' && state.templates.length > 0 ? (
        <ul className="copy-list" aria-label="Saved templates">
          {state.templates.map((template) => (
            <li key={template.id}>
              <button type="button" className="copy-choice" onClick={() => onPick(template)}>
                <strong>{template.name}</strong>
                <span className="muted small">
                  {contentTypeLabel(template.contentType)}
                  {nameOf(template.workspaceId) ? ` · ${nameOf(template.workspaceId)}` : ''}
                </span>
                {template.bodyText.length > 0 ? <span className="muted small">{excerpt(template.bodyText)}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="confirm-actions">
        <button className="button" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
