import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Workspace } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { isEmailPlatform } from '@/lib/emailHosting';
import { messageForWorkspacesLoadError } from '@/lib/messages';
import { allowsSeveralWorkspaces, workspaceWords } from '@/lib/roles';
import { useMember } from '@/session/SessionContext';

/**
 * What opens when a platform is chosen: which product (a company) or client (an agency) to set it up for. Email then goes to that
 * one's hosting settings; the other platforms are not built yet and say so. An individual creator has one workspace, so there is
 * nothing to choose and it is taken at once.
 */
export function PlatformSetupDialog({ platform, onClose }: { platform: { name: string; iconKey: string | null }; onClose: () => void }) {
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const several = allowsSeveralWorkspaces(organization.businessModel);
  const { state, reload } = useWorkspaces();
  const navigate = useNavigate();
  const titleId = useId();
  const email = isEmailPlatform(platform);
  const [chosen, setChosen] = useState<Workspace | null>(null);

  const choose = useCallback(
    (workspace: Workspace) => {
      if (email) {
        onClose();
        navigate(`/platforms/email/${workspace.id}`);
      } else {
        setChosen(workspace);
      }
    },
    [email, navigate, onClose],
  );

  const only = !several && state.status === 'ready' ? state.workspaces[0] : undefined;
  useEffect(() => {
    if (only !== undefined) {
      choose(only);
    }
  }, [only, choose]);

  const title = several && chosen === null ? `Select a ${words.one}` : platform.name;

  return (
    <Modal titleId={titleId} onClose={onClose}>
      <h2 id={titleId}>{title}</h2>

      {chosen !== null ? (
        <>
          <p className="confirm-body" role="status">
            {`${platform.name} is coming soon${several ? ` for ${chosen.name}` : ''}. Only Email can be set up right now.`}
          </p>
          <div className="confirm-actions">
            {several ? (
              <button className="button" type="button" onClick={() => setChosen(null)}>
                {`Choose another ${words.one}`}
              </button>
            ) : null}
            <button className="button button-primary" type="button" autoFocus onClick={onClose}>
              Close
            </button>
          </div>
        </>
      ) : (
        <>
          {several ? <p className="muted">{`Which ${words.one} do you want to set up ${platform.name} for?`}</p> : null}

          {state.status === 'loading' || only !== undefined ? <Loading /> : null}

          {state.status === 'error' ? (
            <ErrorNotice message={messageForWorkspacesLoadError(state.error, words.one)}>
              <button className="button" type="button" onClick={reload}>
                Try again
              </button>
            </ErrorNotice>
          ) : null}

          {state.status === 'ready' && state.workspaces.length === 0 ? (
            <p>
              {`There is no ${words.one} yet. `}
              <Link to="/workspaces">{`Add one first.`}</Link>
            </p>
          ) : null}

          {several && state.status === 'ready' && state.workspaces.length > 0 ? (
            <ul className="pick-list" aria-label={words.many}>
              {state.workspaces.map((workspace) => (
                <li key={workspace.id}>
                  <button className="button pick-item" type="button" onClick={() => choose(workspace)}>
                    {workspace.name}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </Modal>
  );
}
