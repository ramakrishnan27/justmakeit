using Platform.Auth.Models;

namespace Platform.Auth.Interfaces;

public interface IWorkspaceRepository
{
    /// <summary>The live workspaces; a deleted one is not among them.</summary>
    Task<IReadOnlyList<WorkspaceRecord>> ListAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    /// <summary>The deleted workspaces, the most recently deleted first.</summary>
    Task<IReadOnlyList<WorkspaceRecord>> ListDeletedAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    Task InsertAsync(WorkspaceRecord workspace, Guid userId, CancellationToken cancellationToken);

    /// <summary>What deleting the workspace would touch, or null when this organization has no such live workspace.</summary>
    Task<WorkspaceDeletionPreviewRecord?> GetDeletionPreviewAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>
    /// Marks the workspace deleted and moves its scheduled posts back to draft, in one transaction; returns how many posts moved.
    /// Throws <c>NotFoundException</c> (workspace_not_found) or <c>ConflictException</c> (last_workspace, workspace_publishing).
    /// </summary>
    Task<int> SoftDeleteAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>Brings a deleted workspace back. False when this organization has no such deleted workspace.</summary>
    Task<bool> RestoreAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);
}
