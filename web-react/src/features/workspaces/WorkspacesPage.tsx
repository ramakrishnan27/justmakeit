import { useEffect, useRef, useState } from 'react';
import { Can } from '@/access/Can';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import type { Workspace, WorkspaceDeletion } from '@/api/types';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { countLabel } from '@/lib/format';
import { messageForWorkspacesLoadError } from '@/lib/messages';
import { allowsSeveralWorkspaces, workspaceWords } from '@/lib/roles';
import { useMember } from '@/session/SessionContext';
import { AddWorkspaceForm } from './AddWorkspaceForm';
import { DeletedWorkspaces } from './DeletedWorkspaces';
import { DeleteWorkspaceDialog } from './DeleteWorkspaceDialog';
import { useWorkspaces } from './useWorkspaces';
import { WorkspaceList } from './WorkspaceList';

/**
 * The workspaces of the person's organization: a client workspace for each client in an agency, the one workspace of a
 * creator, the workspaces of a company. The add form is shown only to someone whose access token carries the
 * workspaces.create permission, and deleting and restoring only to someone with workspaces.delete, both in an organization
 * that may have several; the server checks all of it again.
 */
export default function WorkspacesPage() {
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const { state, reload, refresh } = useWorkspaces();
  const several = allowsSeveralWorkspaces(organization.businessModel);
  const mayDelete = useCan({ permission: PERMISSIONS.workspacesDelete }) && several;

  const [deleting, setDeleting] = useState<Workspace | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Raised after a deletion or a restore, so the list of deleted workspaces is read again.
  const [version, setVersion] = useState(0);
  const noticeLine = useRef<HTMLDivElement>(null);

  // The card that was acted on is about to go, so focus moves to the line that says what happened.
  useEffect(() => {
    if (notice !== null) {
      noticeLine.current?.focus();
    }
  }, [notice]);

  function changed(message: string) {
    setNotice(message);
    setVersion((count) => count + 1);
    refresh();
  }

  function deleted(workspace: Workspace, result: WorkspaceDeletion) {
    setDeleting(null);
    const moved = result.unscheduledPosts;
    changed(
      moved > 0
        ? `Deleted ${workspace.name}. ${countLabel(moved, 'scheduled post')} went back to draft.`
        : `Deleted ${workspace.name}.`,
    );
  }

  return (
    <>
      <PageTitle documentTitle={words.many === 'Your workspace' ? 'Workspaces' : words.many}>{words.many}</PageTitle>
      <p className="muted">{`The ${words.one}s of ${organization.name || 'your organization'}.`}</p>

      <div role="status">
        {notice !== null ? (
          <div className="notice notice-success" ref={noticeLine} tabIndex={-1}>
            <p>{notice}</p>
          </div>
        ) : null}
      </div>

      <div aria-live="polite">
        {state.status === 'loading' ? <Loading /> : null}

        {state.status === 'error' ? (
          <ErrorNotice message={messageForWorkspacesLoadError(state.error, words.one)}>
            <button className="button" type="button" onClick={reload}>
              Try again
            </button>
          </ErrorNotice>
        ) : null}

        {state.status === 'ready' ? (
          <div>
            {/* The last one stays: an organization always has somewhere to work. */}
            <WorkspaceList
              workspaces={state.workspaces}
              word={words.one}
              onDelete={mayDelete && state.workspaces.length > 1 ? setDeleting : undefined}
            />
            {mayDelete && state.workspaces.length === 1 ? (
              <p className="muted small workspace-hint">{`You need at least one ${words.one}, so the last one cannot be deleted.`}</p>
            ) : null}
            {/* An individual creator has the one workspace they started with. */}
            {several ? (
              <Can permission={PERMISSIONS.workspacesCreate}>
                <AddWorkspaceForm word={words.one} onAdded={reload} />
              </Can>
            ) : null}
            {mayDelete ? (
              <DeletedWorkspaces word={words.one} version={version} onRestored={(workspace) => changed(`Restored ${workspace.name}.`)} />
            ) : null}
          </div>
        ) : null}
      </div>

      {deleting !== null ? (
        <DeleteWorkspaceDialog
          workspace={deleting}
          word={words.one}
          onDeleted={(result) => deleted(deleting, result)}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </>
  );
}
