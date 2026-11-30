namespace Platform.Auth.Models;

public sealed class WorkspaceRecord
{
    public Guid Id { get; set; }
    public Guid AgencyId { get; set; }
    public string Name { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>When the workspace was deleted; null while it is live. Only the list of deleted workspaces reads it.</summary>
    public DateTimeOffset? DeletedAt { get; set; }
}

/// <summary>What deleting a workspace would touch.</summary>
public sealed class WorkspaceDeletionPreviewRecord
{
    /// <summary>Posts waiting for their time; a deletion moves them back to draft.</summary>
    public int ScheduledPosts { get; set; }

    /// <summary>Posts being published at this moment; while there is one, the workspace cannot be deleted.</summary>
    public int PublishingPosts { get; set; }
}
