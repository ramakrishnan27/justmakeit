using Platform.Email.Interfaces;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Email.Services;

/// <summary>What the campaign and contact services check before they do anything.</summary>
internal static class CampaignAccess
{
    /// <summary>
    /// The endpoint's policy has already looked at the access token; this is the same rule again, so no other caller can skip it.
    /// Then: campaigns are for companies and agencies, whatever permissions a creator was given.
    /// </summary>
    public static async Task<(Guid AgencyId, Guid UserId)> RequireAsync(
        ITenantContext tenant,
        ICampaignAccessRepository repository,
        string permission,
        string what,
        CancellationToken cancellationToken)
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        if (!tenant.HasPermission(permission))
        {
            throw new ForbiddenException($"Your role is not allowed to {what}.", "insufficient_permission");
        }

        if (!await repository.OrganizationHasCampaignsAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Campaigns are for companies and marketing agencies.", "campaigns_not_available");
        }

        return (agencyId, userId);
    }

    public static async Task RequireWorkspaceAsync(
        ICampaignAccessRepository repository, Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        if (!await repository.WorkspaceExistsAsync(agencyId, userId, workspaceId, cancellationToken))
        {
            throw WorkspaceNotFound();
        }
    }

    public static NotFoundException WorkspaceNotFound() => new("That product or client was not found.", "workspace_not_found");
}
