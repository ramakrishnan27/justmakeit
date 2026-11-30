import { useEffect, useState } from 'react';
import type { Workspace, WorkspaceDeletion, WorkspaceDeletionPreview } from '@/api/types';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Loading } from '@/components/ui/Notice';
import { countLabel } from '@/lib/format';
import { messageForDeleteWorkspaceError } from '@/lib/messages';
import { useApi } from '@/session/SessionContext';

/**
 * Asks before a workspace is deleted, and first reads what the deletion would touch, so the person knows how many scheduled
 * posts will not go out. The delete button stays off until that is known, and while a post is being published.
 */
export function DeleteWorkspaceDialog({
  workspace,
  word,
  onDeleted,
  onCancel,
}: {
  workspace: Workspace;
  word: string;
  onDeleted: (result: WorkspaceDeletion) => void;
  onCancel: () => void;
}) {
  const api = useApi();
  const [preview, setPreview] = useState<WorkspaceDeletionPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.request<WorkspaceDeletionPreview>(`/v1/workspaces/${workspace.id}/deletion`).then(
      (answer) => {
        if (active) {
          setPreview(answer);
        }
      },
      (failure: unknown) => {
        if (active) {
          setError(messageForDeleteWorkspaceError(failure, word));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [api, workspace.id, word]);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      onDeleted(await api.request<WorkspaceDeletion>(`/v1/workspaces/${workspace.id}`, { method: 'DELETE' }));
    } catch (failure) {
      setError(messageForDeleteWorkspaceError(failure, word));
      setBusy(false);
    }
  }

  const scheduled = preview?.scheduledPosts ?? 0;
  const publishing = preview?.publishingPosts ?? 0;

  return (
    <ConfirmDialog
      title={`Delete ${workspace.name}?`}
      confirmLabel={`Delete ${word}`}
      danger
      busy={busy}
      error={error}
      confirmDisabled={preview === null || publishing > 0}
      onConfirm={() => void confirm()}
      onCancel={onCancel}
    >
      <p>{`Its posts and media are hidden. Nothing is erased, and you can restore the ${word} later.`}</p>
      {preview === null && error === null ? <Loading text="Checking for scheduled posts…" /> : null}
      {scheduled > 0 ? (
        <p className="confirm-warning">
          <strong>{countLabel(scheduled, 'scheduled post')}</strong>
          {` will go back to draft and will not be published. After a restore, schedule ${scheduled === 1 ? 'it' : 'them'} again.`}
        </p>
      ) : null}
      {publishing > 0 ? <p className="confirm-warning">A post is being published right now. Try again in a few minutes.</p> : null}
    </ConfirmDialog>
  );
}
