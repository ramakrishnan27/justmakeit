using System.Text.Json;
using Platform.Email.Models;
using Platform.Helpers.Validation;

namespace Platform.Email.DTOs;

/// <summary>Who a campaign is for, as sent. An empty or missing list does not narrow: every active contact of the product or client.</summary>
public sealed class CampaignAudienceRequest
{
    public IReadOnlyList<string?>? Locations { get; init; }
    public IReadOnlyList<string?>? ProductNames { get; init; }
    public IReadOnlyList<string?>? ClientNames { get; init; }
}

/// <summary>
/// What the editor sends to save a draft. Every reference property is nullable so a missing field is reported as a field error in the
/// API's own problem format. The plain text is never sent: the server derives it from <see cref="BodyDoc"/>.
/// </summary>
public sealed class SaveCampaignRequest
{
    /// <summary>The product (company) or client (agency) whose contacts the campaign is for.</summary>
    public Guid? WorkspaceId { get; init; }

    /// <summary>The kind of campaign: <c>email</c> is the only one that can be written so far.</summary>
    public string? Channel { get; init; }

    public string? Name { get; init; }

    public string? Subject { get; init; }

    public string? PreviewText { get; init; }

    /// <summary>The editor's document. A draft may be saved without a message; scheduling needs one.</summary>
    public JsonElement? BodyDoc { get; init; }

    public CampaignAudienceRequest? Audience { get; init; }

    /// <summary>The time chosen so far. Saving does not schedule: only the schedule call does.</summary>
    public DateTimeOffset? ScheduledAt { get; init; }

    /// <summary>The <c>updatedAt</c> the page loaded. Required when editing: a different value means someone else saved first (409).</summary>
    public DateTimeOffset? ExpectedUpdatedAt { get; init; }
}

public sealed class ScheduleCampaignRequest
{
    public DateTimeOffset? ScheduledAt { get; init; }

    /// <summary>The <c>updatedAt</c> of the campaign that was reviewed, so that what is scheduled is what was seen.</summary>
    public DateTimeOffset? ExpectedUpdatedAt { get; init; }
}

public sealed class AudienceCountRequest
{
    public Guid? WorkspaceId { get; init; }
    public CampaignAudienceRequest? Audience { get; init; }
}

/// <summary>The campaign list's filters, from the query string. Everything is optional.</summary>
public sealed record CampaignListQuery(
    Guid? WorkspaceId = null,
    string? Channel = null,
    string? Status = null,
    string? Search = null,
    DateTimeOffset? From = null,
    DateTimeOffset? To = null,
    int Page = 1,
    int PageSize = CampaignListQuery.DefaultPageSize)
{
    public const int DefaultPageSize = 10;
    public const int MaxPageSize = 100;
    public const int MaxSearch = 200;

    public ValidationErrors Validate()
    {
        var errors = new ValidationErrors();
        if (Channel is not null && !CampaignValues.Channels.Contains(Channel))
        {
            errors.Add("channel", "That is not a kind of campaign.");
        }

        if (Status is not null && !CampaignValues.Statuses.Contains(Status))
        {
            errors.Add("status", "That is not a campaign status.");
        }

        if (Search?.Length > MaxSearch)
        {
            errors.Add("search", $"The search must be at most {MaxSearch} characters.");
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

/// <summary>
/// The span of time the content calendar shows, from the query string: <c>from</c> inclusive, <c>to</c> exclusive, as instants.
/// <c>workspaceId</c> narrows it to one product or client.
/// </summary>
public sealed record CampaignCalendarQuery(DateTimeOffset? From = null, DateTimeOffset? To = null, Guid? WorkspaceId = null)
{
    /// <summary>The same limit as the posts on the calendar: a month grid is at most six weeks.</summary>
    public const int MaxDays = 62;

    public ValidationErrors Validate()
    {
        var errors = new ValidationErrors();
        if (From is null)
        {
            errors.Add("from", "Say where the calendar starts.");
        }

        if (To is null)
        {
            errors.Add("to", "Say where the calendar ends.");
        }

        if (From is { } from && To is { } to)
        {
            if (from >= to)
            {
                errors.Add("to", "The end of the range must be after its start.");
            }
            else if (to - from > TimeSpan.FromDays(MaxDays))
            {
                errors.Add("to", $"The range can be at most {MaxDays} days.");
            }
        }

        return errors;
    }
}

/// <summary>One campaign on the calendar. <c>At</c> is when it is scheduled, or planned while it is a draft.</summary>
public sealed record CampaignCalendarItemResponse(
    Guid Id,
    Guid WorkspaceId,
    string Channel,
    string Name,
    string Subject,
    string Status,
    DateTimeOffset At,
    int Recipients);

/// <param name="Items">The campaigns with a time in the range, earliest first.</param>
/// <param name="Truncated">There were more than one answer carries.</param>
/// <param name="EmailEnabled">Moving, copying and scheduling need Email enabled for the organization.</param>
public sealed record CampaignCalendarResponse(
    IReadOnlyList<CampaignCalendarItemResponse> Items, bool Truncated, bool EmailEnabled);

/// <summary>A new time for a campaign, from the calendar.</summary>
public sealed class CampaignTimeRequest
{
    public DateTimeOffset? ScheduledAt { get; init; }
}

/// <summary>What sending a campaign has done so far.</summary>
/// <param name="Sent">Emails the mail server took.</param>
/// <param name="Failed">Recipients that could not be sent to.</param>
/// <param name="Waiting">Recipients still to be sent to.</param>
/// <param name="Problem">Why it stopped, as a code. Null while all is well.</param>
/// <param name="Detail">What the mail server said, when it said something.</param>
/// <param name="Tracked">Sent emails that carry tracking: the ones whose opening can be known.</param>
/// <param name="Opened">Recipients who opened the email.</param>
/// <param name="Clicked">Recipients who followed a link of it.</param>
public sealed record CampaignSendResponse(
    int Sent, int Failed, int Waiting, string? Problem, string? Detail, int Tracked = 0, int Opened = 0, int Clicked = 0);

/// <param name="Recipients">How many email addresses the audience reaches now.</param>
/// <param name="Send">Null until something has been sent or tried.</param>
public sealed record CampaignResponse(
    Guid Id,
    Guid WorkspaceId,
    string Channel,
    string Name,
    string Subject,
    string PreviewText,
    JsonElement BodyDoc,
    string BodyText,
    CampaignAudience Audience,
    string Status,
    DateTimeOffset? ScheduledAt,
    int Recipients,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    CampaignSendResponse? Send = null);

public sealed record CampaignListItemResponse(
    Guid Id,
    Guid WorkspaceId,
    string Channel,
    string Name,
    string Subject,
    string Excerpt,
    string Status,
    DateTimeOffset? ScheduledAt,
    int Recipients,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    CampaignSendResponse? Send = null);

/// <param name="Items">The campaigns, newest made first.</param>
/// <param name="Page">The page asked for.</param>
/// <param name="PageSize">How many a page holds.</param>
/// <param name="TotalCount">How many match.</param>
/// <param name="TotalPages">How many pages they make.</param>
/// <param name="ChannelCounts">How many match each kind, and <c>all</c>, ignoring the kind filter, for the tabs.</param>
/// <param name="EmailEnabled">Whether the Site admin enabled Email for the organization: writing and scheduling need it.</param>
public sealed record CampaignListResponse(
    IReadOnlyList<CampaignListItemResponse> Items,
    int Page,
    int PageSize,
    int TotalCount,
    int TotalPages,
    IReadOnlyDictionary<string, int> ChannelCounts,
    bool EmailEnabled);

public sealed record AudienceValueResponse(string Value, int Contacts);

/// <summary>What the audience of one product or client can be chosen from. Only counts and group names, never a person.</summary>
/// <param name="TotalContacts">Every contact, whatever its status.</param>
/// <param name="Reachable">The email addresses of the active contacts: what "all contacts" reaches.</param>
/// <param name="Locations">The locations of the active contacts.</param>
/// <param name="ProductNames">Their product names.</param>
/// <param name="ClientNames">Their client names.</param>
public sealed record AudienceOptionsResponse(
    int TotalContacts,
    int Reachable,
    IReadOnlyList<AudienceValueResponse> Locations,
    IReadOnlyList<AudienceValueResponse> ProductNames,
    IReadOnlyList<AudienceValueResponse> ClientNames);

public sealed record AudienceCountResponse(int Recipients);
