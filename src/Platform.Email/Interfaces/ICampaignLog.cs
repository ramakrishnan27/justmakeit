using Platform.Email.DTOs;
using Platform.Email.Models;

namespace Platform.Email.Interfaces;

public interface ICampaignLogRepository
{
    /// <summary>The counts of the whole campaign, its links, and one page of the recipients that match.</summary>
    Task<CampaignLogData> ReadAsync(
        Guid agencyId, Guid userId, Guid campaignId, CampaignLogQuery query, CancellationToken cancellationToken);
}

public interface ICampaignLogService
{
    Task<CampaignLogResponse> GetAsync(Guid campaignId, CampaignLogQuery query, CancellationToken cancellationToken);
}
