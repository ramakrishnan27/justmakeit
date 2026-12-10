using Platform.Helpers.Validation;

namespace Platform.Email.DTOs;

/// <summary>The campaign log's filters, from the query string. Everything is optional.</summary>
public sealed record CampaignLogQuery(
    string? Status = null,
    string? Activity = null,
    string? Search = null,
    DateTimeOffset? From = null,
    DateTimeOffset? To = null,
    int Page = 1,
    int PageSize = CampaignLogQuery.DefaultPageSize)
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;
    public const int MaxSearch = 200;

    /// <summary>What became of the email. <c>waiting</c> is not sent yet; <c>skipped</c> was left out before sending.</summary>
    public static readonly IReadOnlyList<string> Statuses = ["sent", "failed", "waiting", "skipped"];

    /// <summary>What the recipient did. <c>not_opened</c> and <c>not_clicked</c> are only emails that were sent with tracking.</summary>
    public static readonly IReadOnlyList<string> Activities = ["opened", "not_opened", "clicked", "not_clicked", "unsubscribed"];

    public ValidationErrors Validate()
    {
        var errors = new ValidationErrors();
        if (Status is not null && !Statuses.Contains(Status))
        {
            errors.Add("status", "That is not a delivery status.");
        }

        if (Activity is not null && !Activities.Contains(Activity))
        {
            errors.Add("activity", "That is not something a recipient does.");
        }

        if (Search?.Length > MaxSearch)
        {
            errors.Add("search", $"The search must be at most {MaxSearch} characters.");
        }

        if (From is { } from && To is { } to && from >= to)
        {
            errors.Add("to", "The end of the range must be after its start.");
        }

        if (Page < 1 || Page > 100_000)
        {
            errors.Add("page", "The page must be 1 or more.");
        }

        if (PageSize < 1 || PageSize > MaxPageSize)
        {
            errors.Add("pageSize", $"The page size must be from 1 to {MaxPageSize}.");
        }

        return errors;
    }
}

/// <summary>The whole campaign in numbers of recipients, whatever the filters say.</summary>
/// <param name="Tracked">Emails sent with open and click tracking in them: what Opened and Clicked are out of.</param>
public sealed record CampaignLogSummaryResponse(
    int Recipients, int Sent, int Failed, int Waiting, int Skipped, int Tracked, int Opened, int Clicked, int Unsubscribed);

/// <param name="Clicks">How often the link was followed.</param>
/// <param name="Recipients">How many different recipients followed it.</param>
public sealed record CampaignLogLinkResponse(string Url, int Clicks, int Recipients);

/// <summary>One recipient of the campaign.</summary>
/// <param name="Error">Why it could not be sent: what the mail server said, or a code.</param>
/// <param name="Tracked">Whether this email could tell of opens and clicks. When false, zero means not known.</param>
public sealed record CampaignLogItemResponse(
    Guid Id,
    string Email,
    string Name,
    string Status,
    string? Error,
    DateTimeOffset? SentAt,
    bool Tracked,
    int Opens,
    DateTimeOffset? FirstOpenedAt,
    DateTimeOffset? LastOpenedAt,
    int Clicks,
    DateTimeOffset? FirstClickedAt,
    DateTimeOffset? LastClickedAt,
    DateTimeOffset? UnsubscribedAt);

/// <param name="TrackingAvailable">Whether emails sent now would be tracked: recipients must be able to reach this server.</param>
/// <param name="Items">The recipients that match the filters, by address.</param>
public sealed record CampaignLogResponse(
    Guid CampaignId,
    string Name,
    string Subject,
    string Status,
    DateTimeOffset? ScheduledAt,
    CampaignSendResponse? Send,
    bool TrackingAvailable,
    CampaignLogSummaryResponse Summary,
    IReadOnlyList<CampaignLogLinkResponse> Links,
    IReadOnlyList<CampaignLogItemResponse> Items,
    int Page,
    int PageSize,
    int TotalCount,
    int TotalPages);
