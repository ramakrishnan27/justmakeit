using Microsoft.Extensions.Options;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Settings;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Email.Services;

/// <summary>
/// The log of one campaign: who it was sent to and what they did. It names the recipients, so it needs <c>contacts.view</c> as well
/// as <c>campaigns.view</c>.
/// </summary>
public sealed class CampaignLogService(
    ICampaignRepository campaigns,
    ICampaignLogRepository log,
    ITenantContext tenant,
    IOptions<EmailOptions> options) : ICampaignLogService
{
    public async Task<CampaignLogResponse> GetAsync(Guid campaignId, CampaignLogQuery query, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await CampaignAccess.RequireAsync(
            tenant, campaigns, PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        if (!tenant.HasPermission(PermissionKeys.ContactsView))
        {
            throw new ForbiddenException("Your role is not allowed to see who a campaign was sent to.", "insufficient_permission");
        }

        query.Validate().ThrowIfAny();
        var campaign = await campaigns.FindAsync(agencyId, userId, campaignId, cancellationToken)
            ?? throw new NotFoundException("That campaign was not found.", "campaign_not_found");
        var data = await log.ReadAsync(agencyId, userId, campaignId, query, cancellationToken);
        var counts = data.Summary;

        return new CampaignLogResponse(
            campaign.Id,
            campaign.Name,
            campaign.Subject,
            campaign.Status,
            campaign.ScheduledAt,
            new CampaignSendResponse(campaign.SentCount, campaign.FailedCount, campaign.WaitingCount, campaign.Problem, campaign.ProblemDetail),
            TrackingAddress.IsPublic(options.Value.PublicBaseUrl.TrimEnd('/')),
            new CampaignLogSummaryResponse(
                counts.Recipients, counts.Sent, counts.Failed, counts.Waiting, counts.Skipped, counts.Tracked, counts.Opened,
                counts.Clicked, counts.Unsubscribed),
            [.. data.Links.Select(link => new CampaignLogLinkResponse(link.Url, link.Clicks, link.Recipients))],
            [.. data.Items.Select(row => new CampaignLogItemResponse(
                row.Id, row.Email, row.FullName, row.Status, row.Error, row.SentAt, row.Tracked, row.Opens, row.FirstOpenedAt,
                row.LastOpenedAt, row.Clicks, row.FirstClickedAt, row.LastClickedAt, row.UnsubscribedAt))],
            query.Page,
            query.PageSize,
            data.TotalCount,
            (data.TotalCount + query.PageSize - 1) / query.PageSize);
    }
}
