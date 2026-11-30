namespace Platform.Email.Models;

/// <summary>The words the campaign and contact tables use (020_campaigns.sql). A test compares them with the script.</summary>
public static class CampaignValues
{
    public const string Email = "email";

    public const string Draft = "draft";
    public const string Scheduled = "scheduled";
    public const string Sending = "sending";
    public const string Sent = "sent";
    public const string Failed = "failed";

    public const string Active = "active";

    public static readonly IReadOnlyList<string> Channels = [Email, "sms", "whatsapp", "telegram"];

    public static readonly IReadOnlyList<string> Statuses = [Draft, Scheduled, "sending", "sent", "failed", "cancelled"];

    public static readonly IReadOnlyList<string> ContactStatuses = [Active, "inactive", "unsubscribed"];
}

/// <summary>Who a campaign is for. An empty list does not narrow. Stored as JSON (camelCase).</summary>
public sealed record CampaignAudience(
    IReadOnlyList<string> Locations,
    IReadOnlyList<string> ProductNames,
    IReadOnlyList<string> ClientNames)
{
    public static CampaignAudience Everyone { get; } = new([], [], []);
}

/// <summary>One campaign as it is read for editing or previewing.</summary>
public sealed class CampaignRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Channel { get; set; } = CampaignValues.Email;
    public string Name { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public string BodyDoc { get; set; } = "{}";
    public string BodyText { get; set; } = string.Empty;
    public string Audience { get; set; } = "{}";
    public string Status { get; set; } = CampaignValues.Draft;
    public DateTimeOffset? ScheduledAt { get; set; }
    public int Recipients { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public int SentCount { get; set; }
    public int FailedCount { get; set; }
    public int WaitingCount { get; set; }
    public string? Problem { get; set; }
    public string? ProblemDetail { get; set; }
}

/// <summary>One row of the list.</summary>
public sealed class CampaignListRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Channel { get; set; } = CampaignValues.Email;
    public string Name { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string Excerpt { get; set; } = string.Empty;
    public string Status { get; set; } = CampaignValues.Draft;
    public DateTimeOffset? ScheduledAt { get; set; }
    public int Recipients { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    public int SentCount { get; set; }
    public int FailedCount { get; set; }
    public int WaitingCount { get; set; }
    public string? Problem { get; set; }
    public string? ProblemDetail { get; set; }
}

/// <summary>One campaign that has a time in the calendar's range.</summary>
public sealed class CampaignCalendarRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Channel { get; set; } = CampaignValues.Email;
    public string Name { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string Status { get; set; } = CampaignValues.Draft;
    public DateTimeOffset At { get; set; }
    public int Recipients { get; set; }
}

public sealed record CampaignPage(
    IReadOnlyList<CampaignListRow> Items,
    int TotalCount,
    IReadOnlyDictionary<string, int> ChannelCounts);

/// <summary>The checked and normalized values of a campaign that is about to be written. The audience is JSON text.</summary>
public sealed record CampaignValuesToSave(
    Guid WorkspaceId,
    string Channel,
    string Name,
    string Subject,
    string PreviewText,
    string BodyDoc,
    string BodyText,
    string Audience,
    DateTimeOffset? ScheduledAt);

public enum CampaignWriteResult
{
    Saved,
    WorkspaceNotFound,

    /// <summary>Someone saved the campaign, or changed its status, after the caller read it.</summary>
    Changed,
    NotFound
}

/// <summary>A value contacts share (a location, a product name) and how many active contacts have it.</summary>
public sealed class AudienceValueRow
{
    public string Kind { get; set; } = string.Empty;
    public string Value { get; set; } = string.Empty;
    public int Contacts { get; set; }
}

public sealed record AudienceOptions(int TotalContacts, int Reachable, IReadOnlyList<AudienceValueRow> Values);

/// <summary>A customer as it is listed.</summary>
public sealed class ContactRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Uid { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string Mobile { get; set; } = string.Empty;
    public string Location { get; set; } = string.Empty;
    public string ProductName { get; set; } = string.Empty;
    public string ClientName { get; set; } = string.Empty;
    public string Status { get; set; } = CampaignValues.Active;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed record ContactPage(IReadOnlyList<ContactRow> Items, int TotalCount);

/// <summary>One checked row of an uploaded file.</summary>
public sealed record ContactValues(
    string Uid,
    string FullName,
    string Email,
    string Mobile,
    string Location,
    string ProductName,
    string ClientName,
    string Status);

public sealed record ContactImportCounts(int Added, int Updated);

public enum ContactWriteResult
{
    Saved,
    WorkspaceNotFound,

    /// <summary>The product or client already has another contact with that UID.</summary>
    UidTaken,

    /// <summary>Someone saved the contact after the caller read it.</summary>
    Changed,
    NotFound
}
