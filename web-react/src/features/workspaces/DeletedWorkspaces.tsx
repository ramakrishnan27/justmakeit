import { useEffect, useState } from 'react';
import type { DeletedWorkspace } from '@/api/types';
import { ErrorNotice } from '@/components/ui/Notice';
import { formatDate } from '@/lib/format';
import { messageForDeletedWorkspacesLoadError, messageForRestoreWorkspaceError } from '@/lib/messages';
import { useApi } from '@/session/SessionContext';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; workspaces: DeletedWorkspace[] };

/**
 * The deleted workspaces, each with a Restore button. Nothing is drawn while there are none. The page shows it only to someone
 * who holds workspaces.delete, so nobody else asks the server for the list; a change of `version` reads it again.
 */
export function DeletedWorkspaces({ word, version, onRestored }: { word: string; version: number; onRestored: (workspace: DeletedWorkspace) => void }) {
  const api = useApi();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.request<DeletedWorkspace[]>('/v1/workspaces/deleted').then(
      (workspaces) => {
        if (active) {
          setState({ status: 'ready', workspaces });
          setRestoring(null);
        }
      },
      (failure: unknown) => {
        if (active) {
          setState({ status: 'error', error: failure });
          setRestoring(null);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [api, version, attempt]);

  async function restore(workspace: DeletedWorkspace) {
    setRestoring(workspace.id);
    setError(null);
    try {
      await api.request(`/v1/workspaces/${workspace.id}/restore`, { method: 'POST' });
      // The buttons stay off until the page has read the lists again.
      onRestored(workspace);
    } catch (failure) {
      setError(messageForRestoreWorkspaceError(failure, word));
      setRestoring(null);
    }
  }

  if (state.status === 'loading') {
    return null;
  }

  if (state.status === 'error') {
    return (
      <ErrorNotice message={messageForDeletedWorkspacesLoadError(state.error, word)}>
        <button className="button" type="button" onClick={() => setAttempt((count) => count + 1)}>
          Try again
        </button>
      </ErrorNotice>
    );
  }

  if (state.workspaces.length === 0) {
    return null;
  }

  return (
    <section className="deleted-workspaces" aria-labelledby="deleted-workspaces-title">
      <h3 id="deleted-workspaces-title">{`Deleted ${word}s`}</h3>
      <p className="muted small">Hidden, not erased. Restoring brings back the posts and media; posts that were scheduled stay drafts.</p>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="workspace-list">
        {state.workspaces.map((workspace) => (
          <li className="card workspace" key={workspace.id}>
            <div className="workspace-text">
              <h4 className="workspace-name">{workspace.name}</h4>
              <p className="muted small">Deleted {formatDate(workspace.deletedAt)}</p>
            </div>
            <button
              className="button"
              type="button"
              aria-label={`Restore ${workspace.name}`}
              disabled={restoring !== null}
              onClick={() => void restore(workspace)}
            >
              {restoring === workspace.id ? 'Restoring…' : 'Restore'}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
