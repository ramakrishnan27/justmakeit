namespace Platform.Email.Models;

public sealed class CampaignLogCounts
{
    public int Recipients { get; set; }
    public int Sent { get; set; }
    public int Failed { get; set; }
    public int Waiting { get; set; }
    public int Skipped { get; set; }
    public int Tracked { get; set; }
    public int Opened { get; set; }
    public int Clicked { get; set; }
    public int Unsubscribed { get; set; }
}

public sealed class CampaignLogLinkRow
{
    public string Url { get; set; } = string.Empty;
    public int Clicks { get; set; }
    public int Recipients { get; set; }
}

public sealed class CampaignLogRow
{
    public Guid Id { get; set; }
    public string Email { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public string? Error { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    public bool Tracked { get; set; }
    public int Opens { get; set; }
    public DateTimeOffset? FirstOpenedAt { get; set; }
    public DateTimeOffset? LastOpenedAt { get; set; }
    public int Clicks { get; set; }
    public DateTimeOffset? FirstClickedAt { get; set; }
    public DateTimeOffset? LastClickedAt { get; set; }
    public DateTimeOffset? UnsubscribedAt { get; set; }
}

public sealed record CampaignLogData(
    CampaignLogCounts Summary,
    IReadOnlyList<CampaignLogLinkRow> Links,
    IReadOnlyList<CampaignLogRow> Items,
    int TotalCount);
