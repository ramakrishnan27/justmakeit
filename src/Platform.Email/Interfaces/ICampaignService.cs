using Platform.Email.DTOs;

namespace Platform.Email.Interfaces;

/// <summary>Campaigns. Nothing is sent: a campaign is written, and scheduled for a sender that comes later.</summary>
public interface ICampaignService
{
    Task<CampaignListResponse> ListAsync(CampaignListQuery query, CancellationToken cancellationToken);

    Task<CampaignResponse> GetAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>The campaigns with a time in a span of time, for the content calendar.</summary>
    Task<CampaignCalendarResponse> CalendarAsync(CampaignCalendarQuery query, CancellationToken cancellationToken);

    /// <summary>Moves the time a draft is planned for. It does not schedule it.</summary>
    Task SetPlannedDateAsync(Guid id, CampaignTimeRequest request, CancellationToken cancellationToken);

    /// <summary>Moves a scheduled campaign to another time. It stays scheduled.</summary>
    Task RescheduleAsync(Guid id, CampaignTimeRequest request, CancellationToken cancellationToken);

    Task<CampaignResponse> CreateAsync(SaveCampaignRequest request, CancellationToken cancellationToken);

    Task<CampaignResponse> UpdateAsync(Guid id, SaveCampaignRequest request, CancellationToken cancellationToken);

    Task<CampaignResponse> DuplicateAsync(Guid id, CancellationToken cancellationToken);

    Task DeleteAsync(Guid id, CancellationToken cancellationToken);

    Task<CampaignResponse> ScheduleAsync(Guid id, ScheduleCampaignRequest request, CancellationToken cancellationToken);

    Task<CampaignResponse> UnscheduleAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>The saved campaign as the HTML of the email.</summary>
    Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken);

    Task<AudienceOptionsResponse> AudienceOptionsAsync(Guid? workspaceId, CancellationToken cancellationToken);

    Task<AudienceCountResponse> CountAudienceAsync(AudienceCountRequest request, CancellationToken cancellationToken);
}

/// <summary>The customers of each product or client: reading needs <c>contacts.view</c>, changing them <c>contacts.manage</c>.</summary>
public interface IContactService
{
    Task<ContactListResponse> ListAsync(ContactListQuery query, CancellationToken cancellationToken);

    Task<ContactImportResponse> ImportAsync(Guid? workspaceId, Stream file, long length, CancellationToken cancellationToken);

    Task<ContactResponse> AddAsync(SaveContactRequest request, CancellationToken cancellationToken);

    Task<ContactResponse> UpdateAsync(Guid id, SaveContactRequest request, CancellationToken cancellationToken);

    Task DeleteAsync(Guid id, CancellationToken cancellationToken);
}
