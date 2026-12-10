using Platform.Email.DTOs;
using Platform.Email.Models;

namespace Platform.Email.Interfaces;

// Every method opens a connection for the organization and user it is given, so row-level security applies, writes the organization
// into each WHERE as well, and leaves out what belongs to a deleted product or client.

/// <summary>What campaigns ask before they do anything.</summary>
public interface ICampaignAccessRepository
{
    /// <summary>Whether the organization is a company or an agency: an individual creator has no campaigns.</summary>
    Task<bool> OrganizationHasCampaignsAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);
}

public interface ICampaignRepository : ICampaignAccessRepository
{
    Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    Task<CampaignPage> ListAsync(Guid agencyId, Guid userId, CampaignListQuery query, CancellationToken cancellationToken);

    Task<CampaignRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>
    /// The campaigns that are not cancelled and whose time is in <c>[from, to)</c>, earliest first, at most <paramref name="limit"/>.
    /// </summary>
    Task<IReadOnlyList<CampaignCalendarRow>> CalendarAsync(
        Guid agencyId, Guid userId, Guid? workspaceId, DateTimeOffset from, DateTimeOffset to, int limit,
        CancellationToken cancellationToken);

    /// <summary>
    /// Changes only the time of a campaign that still has <paramref name="status"/> (draft or scheduled). False when it does not.
    /// </summary>
    Task<bool> SetTimeAsync(
        Guid agencyId, Guid userId, Guid id, string status, DateTimeOffset scheduledAt, CancellationToken cancellationToken);

    Task<CampaignWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid id, CampaignValuesToSave values, CancellationToken cancellationToken);

    /// <summary>
    /// Writes only a campaign that is still <paramref name="status"/> (draft, scheduled or failed) and that nobody saved since
    /// <paramref name="expectedUpdatedAt"/>. The time is taken from the values only for a draft: a scheduled or failed one keeps its own.
    /// </summary>
    Task<CampaignWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, string status, CampaignValuesToSave values, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken);

    /// <summary>Schedules only a draft that nobody saved since <paramref name="expectedUpdatedAt"/>.</summary>
    Task<CampaignWriteResult> ScheduleAsync(
        Guid agencyId, Guid userId, Guid id, Guid workspaceId, DateTimeOffset scheduledAt, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken);

    /// <summary>Whether the product or client has a default email hosting configuration to send with.</summary>
    Task<bool> HasEmailHostingAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>
    /// Takes a campaign that is scheduled, being sent (which stops it) or failed back to draft. False when it is none of these.
    /// </summary>
    Task<bool> UnscheduleAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>Deletes a draft. False when there was no such draft.</summary>
    Task<bool> DeleteDraftAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>The counts and group names the audience of one product or client is chosen from.</summary>
    Task<AudienceOptions> AudienceOptionsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>How many email addresses an audience reaches.</summary>
    Task<int> CountRecipientsAsync(
        Guid agencyId, Guid userId, Guid workspaceId, string audienceJson, CancellationToken cancellationToken);
}
