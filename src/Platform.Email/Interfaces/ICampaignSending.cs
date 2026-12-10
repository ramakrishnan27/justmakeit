using Platform.Email.Models;

namespace Platform.Email.Interfaces;

// The sender acts for no person: every method except ClaimAsync opens a connection for the organization it is given, so row-level
// security applies. Nothing here returns anything of another organization.

public interface ICampaignSendRepository
{
    /// <summary>
    /// Fails scheduled campaigns that are too late, starts the ones that are due, and answers the ones being sent. Across
    /// organizations, through a database function that returns ids only.
    /// </summary>
    Task<IReadOnlyList<ClaimedCampaign>> ClaimAsync(int limit, int maxLateMinutes, CancellationToken cancellationToken);

    /// <summary>Null when the campaign is not being sent any more.</summary>
    Task<SendJob?> LoadAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken);

    /// <summary>The default email hosting of a product or client.</summary>
    Task<SendingServer?> FindServerAsync(Guid agencyId, Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>
    /// Writes down who the campaign goes to, once per send: the audience as it is now, leaving out whoever already received it and
    /// whoever unsubscribed.
    /// </summary>
    Task PrepareAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken);

    /// <summary>Marks as failed what was left half done long ago. It is not sent again: the server may have taken it.</summary>
    Task FailInterruptedAsync(Guid agencyId, Guid campaignId, TimeSpan olderThan, CancellationToken cancellationToken);

    /// <summary>
    /// Takes the next recipient and marks it as being sent. Null when there is none to send now, or the campaign was stopped.
    /// </summary>
    Task<Delivery?> ClaimDeliveryAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken);

    /// <summary>The row of each web address of a campaign, made if it is not there, by address.</summary>
    Task<IReadOnlyDictionary<string, Guid>> EnsureLinksAsync(
        Guid agencyId, Guid campaignId, Guid workspaceId, IReadOnlyList<string> urls, CancellationToken cancellationToken);

    /// <summary>Notes that a recipient's email carries tracking.</summary>
    Task MarkTrackedAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken);

    Task MarkSentAsync(Guid agencyId, Guid campaignId, Guid deliveryId, CancellationToken cancellationToken);

    Task MarkFailedAsync(Guid agencyId, Guid deliveryId, string? error, CancellationToken cancellationToken);

    /// <summary>Puts a recipient back to be tried later, counting this try.</summary>
    Task RetryDeliveryAsync(Guid agencyId, Guid deliveryId, TimeSpan after, string? error, CancellationToken cancellationToken);

    /// <summary>Puts a recipient back without counting: nothing was tried for it.</summary>
    Task ReleaseDeliveryAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken);

    /// <summary>Counts a failure to reach the server and holds the campaign for a while. Answers how many there have been.</summary>
    Task<int> HoldAsync(Guid agencyId, Guid campaignId, TimeSpan baseDelay, CancellationToken cancellationToken);

    /// <summary>Stops a campaign that is being sent: it becomes failed, with why.</summary>
    Task FailAsync(Guid agencyId, Guid campaignId, string problem, string? detail, CancellationToken cancellationToken);

    /// <summary>
    /// If nobody is left to send to, the campaign becomes sent (somebody received it) or failed (nobody did). Answers the new
    /// status, or null while there is still something to do.
    /// </summary>
    Task<string?> CompleteAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken);
}

/// <summary>What a recipient's unsubscribe link does. The organization comes from the signed link, never from a session.</summary>
public interface ISuppressionRepository
{
    /// <summary>The address a delivery went to, or null when there is no such delivery.</summary>
    Task<string?> FindAddressAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken);

    /// <summary>Records that the address of this delivery wants no more email from its product or client.</summary>
    Task<bool> UnsubscribeAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken);
}

/// <summary>The secret part of an unsubscribe link: which delivery, signed so that it cannot be made up or changed.</summary>
public interface IUnsubscribeTokens
{
    string Create(Guid agencyId, Guid deliveryId);

    bool TryRead(string token, out Guid agencyId, out Guid deliveryId);
}

/// <summary>
/// What the tracking links of an email record. The organization comes from the signed link, never from a session. One recipient's
/// opens and clicks are each counted only up to a limit, so a link opened in a loop cannot fill the database.
/// </summary>
public interface ITrackingRepository
{
    Task RecordOpenAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken);

    /// <summary>Records the click and answers where the link goes, or null when there is no such link.</summary>
    Task<string?> FollowAsync(Guid agencyId, Guid deliveryId, Guid linkId, CancellationToken cancellationToken);
}

/// <summary>The secret part of the open picture and of each tracked link: signed, so neither can be made up or changed.</summary>
public interface ITrackingTokens
{
    string Open(Guid agencyId, Guid deliveryId);

    string Click(Guid agencyId, Guid deliveryId, Guid linkId);

    bool TryReadOpen(string token, out Guid agencyId, out Guid deliveryId);

    bool TryReadClick(string token, out Guid agencyId, out Guid deliveryId, out Guid linkId);
}

public interface ICampaignSender
{
    /// <summary>Sends some of what is due, and answers how many emails the mail server took.</summary>
    Task<int> ProcessDueAsync(CancellationToken cancellationToken);
}
