using Microsoft.Extensions.Logging;
using Platform.Auth.DTOs;
using Platform.Auth.Interfaces;
using Platform.Auth.Models;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Auth.Services;

public sealed class WorkspaceService(
    IWorkspaceRepository workspaces,
    IAgencyRepository agencies,
    ITenantContext tenant,
    TimeProvider time,
    ILogger<WorkspaceService> logger) : IWorkspaceService
{
    public async Task<IReadOnlyList<WorkspaceResponse>> ListAsync(CancellationToken cancellationToken)
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        // The workspaces.view policy already stopped everyone else; this is the same rule, checked
        // again here so no other caller of the service can skip it.
        if (!tenant.HasPermission(PermissionKeys.WorkspacesView))
        {
            throw new ForbiddenException("Your role is not allowed to see workspaces.", "insufficient_permission");
        }

        var rows = await workspaces.ListAsync(agencyId, userId, cancellationToken);
        return rows.Select(ToResponse).ToList();
    }

    public async Task<WorkspaceResponse> CreateAsync(CreateWorkspaceRequest request, CancellationToken cancellationToken)
    {
        request.Validate().ThrowIfAny();

        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        // The workspaces.create policy already stopped everyone else; this is the same rule, checked
        // again here so no other caller of the service can skip it.
        if (!tenant.HasPermission(PermissionKeys.WorkspacesCreate))
        {
            throw new ForbiddenException("Your role is not allowed to create workspaces.", "insufficient_permission");
        }

        // An individual creator has the one workspace made at sign-up. No role reaches this point for a
        // creator today; the rule is checked on its own so it still holds if the role rules change.
        var agency = await agencies.GetAsync(agencyId, userId, cancellationToken)
                     ?? throw new UnauthorizedException("You are no longer a member of this organization.", "membership_ended");
        if (!agency.BusinessModel.AllowsSeveralWorkspaces()
            && (await workspaces.ListAsync(agencyId, userId, cancellationToken)).Count > 0)
        {
            throw new ConflictException("An individual creator has one workspace.", "workspace_limit");
        }

        var workspace = new WorkspaceRecord
        {
            Id = Guid.NewGuid(),
            AgencyId = agencyId,
            Name = request.Name!.Trim(),
            CreatedAt = time.GetUtcNow()
        };
        await workspaces.InsertAsync(workspace, userId, cancellationToken);

        logger.LogInformation("User {UserId} created workspace {WorkspaceId} in organization {AgencyId}", userId, workspace.Id, agencyId);
        return ToResponse(workspace);
    }

    public async Task<IReadOnlyList<DeletedWorkspaceResponse>> ListDeletedAsync(CancellationToken cancellationToken)
    {
        var (agencyId, userId) = RequireDeletePermission();

        var rows = await workspaces.ListDeletedAsync(agencyId, userId, cancellationToken);
        return rows.Select(row => new DeletedWorkspaceResponse(row.Id, row.Name, row.CreatedAt, row.DeletedAt!.Value)).ToList();
    }

    public async Task<WorkspaceDeletionPreviewResponse> PreviewDeletionAsync(Guid workspaceId, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = RequireDeletePermission();
        await EnsureWorkspacesCanBeDeletedAsync(agencyId, userId, cancellationToken);

        var preview = await workspaces.GetDeletionPreviewAsync(agencyId, userId, workspaceId, cancellationToken)
                      ?? throw new NotFoundException("That workspace was not found.", "workspace_not_found");
        return new WorkspaceDeletionPreviewResponse(preview.ScheduledPosts, preview.PublishingPosts);
    }

    public async Task<WorkspaceDeletionResponse> DeleteAsync(Guid workspaceId, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = RequireDeletePermission();
        await EnsureWorkspacesCanBeDeletedAsync(agencyId, userId, cancellationToken);

        // The rules that depend on other rows (one workspace stays, nothing is being published) are checked by the database
        // inside the transaction that deletes, where they cannot change in between.
        var unscheduled = await workspaces.SoftDeleteAsync(agencyId, userId, workspaceId, cancellationToken);

        logger.LogInformation(
            "User {UserId} deleted workspace {WorkspaceId} in organization {AgencyId}; {Unscheduled} scheduled posts went back to draft",
            userId, workspaceId, agencyId, unscheduled);
        return new WorkspaceDeletionResponse(unscheduled);
    }

    public async Task RestoreAsync(Guid workspaceId, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = RequireDeletePermission();

        if (!await workspaces.RestoreAsync(agencyId, userId, workspaceId, cancellationToken))
        {
            throw new NotFoundException("That workspace was not found.", "workspace_not_found");
        }

        logger.LogInformation("User {UserId} restored workspace {WorkspaceId} in organization {AgencyId}", userId, workspaceId, agencyId);
    }

    // The workspaces.delete policy already stopped everyone else; this is the same rule, checked
    // again here so no other caller of the service can skip it.
    private (Guid AgencyId, Guid UserId) RequireDeletePermission()
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();
        if (!tenant.HasPermission(PermissionKeys.WorkspacesDelete))
        {
            throw new ForbiddenException("Your role is not allowed to delete workspaces.", "insufficient_permission");
        }

        return (agencyId, userId);
    }

    // Only an organization that may have several workspaces (a company's products, an agency's clients) deletes them, whatever
    // permission someone was given.
    private async Task EnsureWorkspacesCanBeDeletedAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        var agency = await agencies.GetAsync(agencyId, userId, cancellationToken)
                     ?? throw new UnauthorizedException("You are no longer a member of this organization.", "membership_ended");
        if (!agency.BusinessModel.AllowsSeveralWorkspaces())
        {
            throw new ConflictException("An individual creator keeps their workspace.", "workspace_not_deletable");
        }
    }

    private static WorkspaceResponse ToResponse(WorkspaceRecord workspace) =>
        new(workspace.Id, workspace.Name, workspace.CreatedAt);
}
