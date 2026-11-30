namespace Platform.Auth.DTOs;

public sealed record WorkspaceResponse(Guid Id, string Name, DateTimeOffset CreatedAt);

public sealed record DeletedWorkspaceResponse(Guid Id, string Name, DateTimeOffset CreatedAt, DateTimeOffset DeletedAt);

/// <summary>What deleting a workspace would touch, for the confirmation question.</summary>
public sealed record WorkspaceDeletionPreviewResponse(int ScheduledPosts, int PublishingPosts);

/// <summary>What a deletion did: how many scheduled posts went back to draft.</summary>
public sealed record WorkspaceDeletionResponse(int UnscheduledPosts);
