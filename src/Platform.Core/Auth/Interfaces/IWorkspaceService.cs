using Platform.Auth.DTOs;

namespace Platform.Auth.Interfaces;

public interface IWorkspaceService
{
    /// <summary>The workspaces of the current organization.</summary>
    Task<IReadOnlyList<WorkspaceResponse>> ListAsync(CancellationToken cancellationToken);

    /// <summary>
    /// Creates a workspace in the current organization. Organization admins only; an individual creator
    /// already has their one workspace, so a second is a conflict.
    /// </summary>
    Task<WorkspaceResponse> CreateAsync(CreateWorkspaceRequest request, CancellationToken cancellationToken);

    /// <summary>The deleted workspaces of the current organization. Needs workspaces.delete.</summary>
    Task<IReadOnlyList<DeletedWorkspaceResponse>> ListDeletedAsync(CancellationToken cancellationToken);

    /// <summary>What deleting a workspace would touch. Needs workspaces.delete.</summary>
    Task<WorkspaceDeletionPreviewResponse> PreviewDeletionAsync(Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>
    /// Deletes a workspace softly: it and what belongs to it are left out of the application until it is restored. Needs
    /// workspaces.delete; never for an individual creator, never the last live workspace, never while a post is being published.
    /// </summary>
    Task<WorkspaceDeletionResponse> DeleteAsync(Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>Brings a deleted workspace back. Needs workspaces.delete.</summary>
    Task RestoreAsync(Guid workspaceId, CancellationToken cancellationToken);
}
