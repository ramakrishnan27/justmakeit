import type { Workspace } from '@/api/types';
import { countLabel, formatDate } from '@/lib/format';

/** The live workspaces. With `onDelete`, each card offers to delete its workspace. */
export function WorkspaceList({
  workspaces,
  word,
  onDelete,
}: {
  workspaces: readonly Workspace[];
  word: string;
  onDelete?: (workspace: Workspace) => void;
}) {
  return (
    <>
      <p className="muted small">{countLabel(workspaces.length, word)}</p>
      <ul className="workspace-list">
        {workspaces.map((workspace) => (
          <li className="card workspace" key={workspace.id}>
            <div className="workspace-text">
              <h3 className="workspace-name">{workspace.name}</h3>
              <p className="muted small">Created {formatDate(workspace.createdAt)}</p>
            </div>
            {onDelete ? (
              <button className="button workspace-delete" type="button" aria-label={`Delete ${workspace.name}`} onClick={() => onDelete(workspace)}>
                Delete
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
