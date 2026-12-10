using Platform.Contact.Interfaces;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Contact.Services;

/// <summary>What the contact service checks before it does anything.</summary>
internal static class ContactAccess
{
    /// <summary>
    /// The endpoint's policy has already looked at the access token; this is the same rule again, so no other caller can skip it.
    /// Then: contacts are for companies and agencies, whatever permissions a creator was given. The error code and its words are
    /// the ones campaigns answer with, which the web client knows.
    /// </summary>
    public static async Task<(Guid AgencyId, Guid UserId)> RequireAsync(
        ITenantContext tenant,
        IContactRepository repository,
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

        if (!await repository.OrganizationHasContactsAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Campaigns are for companies and marketing agencies.", "campaigns_not_available");
        }

        return (agencyId, userId);
    }

    public static async Task RequireWorkspaceAsync(
        IContactRepository repository, Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        if (!await repository.WorkspaceExistsAsync(agencyId, userId, workspaceId, cancellationToken))
        {
            throw WorkspaceNotFound();
        }
    }

    public static NotFoundException WorkspaceNotFound() => new("That product or client was not found.", "workspace_not_found");
}
