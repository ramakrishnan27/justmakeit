using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Settings;

namespace Platform.Email.Services;

/// <summary>
/// Sends due campaigns, a little at each call. The rules:
/// <list type="bullet">
/// <item>A recipient is marked before the mail server is spoken to, and one left marked is never sent again by itself: nobody gets a
/// campaign twice.</item>
/// <item>A problem with the settings (password, sender, encryption) stops the campaign at once, rather than failing every recipient.</item>
/// <item>A server that cannot be reached, or asks to try later, is tried again a few times.</item>
/// <item>A recipient the server refuses for good is failed and the rest go on.</item>
/// <item>Opens and clicks are tracked only when recipients can reach this server (<see cref="TrackingAddress.IsPublic"/>);
/// otherwise the email goes out with its links as written.</item>
/// </list>
/// Addresses, names, subjects and bodies are never logged: only ids and codes.
/// </summary>
public sealed class CampaignSender(
    ICampaignSendRepository repository,
    IEmailImageRepository images,
    ISmtpTransport transport,
    ISmtpPasswordProtector protector,
    IUnsubscribeTokens tokens,
    ITrackingTokens tracking,
    IOptions<EmailOptions> options,
    ILogger<CampaignSender> logger) : ICampaignSender
{
    private const int MaxCampaigns = 10;

    /// <summary>A recipient marked longer ago than this was left by a sender that stopped. Far longer than one send may take.</summary>
    private static readonly TimeSpan Interrupted = TimeSpan.FromMinutes(10);

    private static readonly TimeSpan RetryDelay = TimeSpan.FromMinutes(1);

    public async Task<int> ProcessDueAsync(CancellationToken cancellationToken)
    {
        var settings = options.Value.Campaigns;
        var claimed = await repository.ClaimAsync(MaxCampaigns, settings.MaxLateMinutes, cancellationToken);
        // How many of each campaign this call may send, so that a minute holds about MessagesPerMinute of them.
        var share = Math.Max(1, settings.MessagesPerMinute * settings.PollSeconds / 60);

        var sent = 0;
        foreach (var campaign in claimed)
        {
            try
            {
                sent += await SendSomeAsync(campaign, share, cancellationToken);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // One campaign that cannot be handled does not hold up the others.
                logger.LogError(exception, "Sending campaign {CampaignId} failed; trying again later", campaign.CampaignId);
            }
        }

        return sent;
    }

    private async Task<int> SendSomeAsync(ClaimedCampaign campaign, int share, CancellationToken cancellationToken)
    {
        var (agencyId, campaignId) = (campaign.AgencyId, campaign.CampaignId);
        var job = await repository.LoadAsync(agencyId, campaignId, cancellationToken);
        if (job is null)
        {
            return 0;
        }

        if (job.WorkspaceDeleted)
        {
            await StopAsync(campaign, SendProblems.WorkspaceDeleted, null, cancellationToken);
            return 0;
        }

        if (!campaign.EmailEnabled)
        {
            await StopAsync(campaign, SendProblems.PlatformNotEnabled, null, cancellationToken);
            return 0;
        }

        var baseUrl = options.Value.PublicBaseUrl.TrimEnd('/');
        if (baseUrl.Length == 0 || !protector.IsConfigured)
        {
            await StopAsync(campaign, SendProblems.SendingNotConfigured, null, cancellationToken);
            return 0;
        }

        var hosting = await repository.FindServerAsync(agencyId, job.WorkspaceId, cancellationToken);
        if (hosting is null)
        {
            await StopAsync(campaign, SendProblems.NoEmailHosting, null, cancellationToken);
            return 0;
        }

        SmtpServer server;
        try
        {
            server = new SmtpServer(
                hosting.SmtpHost, hosting.SmtpPort, Enum.Parse<SmtpSecurity>(hosting.Security, ignoreCase: true), hosting.Username,
                protector.Unprotect(hosting.PasswordEncrypted, agencyId, hosting.Id));
        }
        catch (CryptographicException)
        {
            await StopAsync(campaign, SendProblems.PasswordUnreadable, null, cancellationToken);
            return 0;
        }

        if (!job.Prepared)
        {
            await repository.PrepareAsync(agencyId, campaignId, cancellationToken);
        }

        await repository.FailInterruptedAsync(agencyId, campaignId, Interrupted, cancellationToken);

        using var document = JsonDocument.Parse(job.BodyDoc);
        var track = TrackingAddress.IsPublic(baseUrl);
        var links = track
            ? await repository.EnsureLinksAsync(
                agencyId, campaignId, job.WorkspaceId, EmailRenderer.WebLinks(document.RootElement), cancellationToken)
            : null;
        // The pictures of the message travel inside it: loaded once for all the recipients of this call. A picture that cannot be
        // found is left out of the email, which goes on without it.
        var pictures = await images.LoadAsync(agencyId, null, EmailImageRules.References(document.RootElement), cancellationToken);
        var sent = 0;
        for (var i = 0; i < share; i++)
        {
            var delivery = await repository.ClaimDeliveryAsync(agencyId, campaignId, cancellationToken);
            if (delivery is null)
            {
                break;
            }

            var unsubscribe = $"{baseUrl}/u/{tokens.Create(agencyId, delivery.Id)}";
            Func<string, string>? trackLink = null;
            string? pixel = null;
            if (links is not null)
            {
                // Written down before the email leaves: an open can arrive at once.
                await repository.MarkTrackedAsync(agencyId, delivery.Id, cancellationToken);
                pixel = $"{baseUrl}/t/o/{tracking.Open(agencyId, delivery.Id)}";
                trackLink = url => links.TryGetValue(url, out var linkId)
                    ? $"{baseUrl}/t/c/{tracking.Click(agencyId, delivery.Id, linkId)}"
                    : url;
            }

            var message = Compose(job, document.RootElement, hosting, delivery, unsubscribe, trackLink, pixel, pictures);
            var outcome = await transport.SendAsync(server, message, cancellationToken);

            // What happened is written down even while the application is stopping.
            if (outcome.Succeeded)
            {
                await repository.MarkSentAsync(agencyId, campaignId, delivery.Id, CancellationToken.None);
                sent++;
                continue;
            }

            if (!await HandleFailureAsync(campaign, delivery, outcome, CancellationToken.None))
            {
                return sent;
            }
        }

        var status = await repository.CompleteAsync(agencyId, campaignId, cancellationToken);
        if (status is not null)
        {
            logger.LogInformation("Campaign {CampaignId} finished as {Status}", campaignId, status);
        }

        return sent;
    }

    /// <summary>False when this campaign should not go on now.</summary>
    private async Task<bool> HandleFailureAsync(
        ClaimedCampaign campaign, Delivery delivery, SmtpOutcome outcome, CancellationToken cancellationToken)
    {
        var (agencyId, campaignId) = (campaign.AgencyId, campaign.CampaignId);
        var maxAttempts = options.Value.Campaigns.MaxAttempts;
        var code = SendProblems.Of(outcome.Failure);
        // A reply that starts with 4 means "not now"; one that starts with 5 means "no".
        var later = outcome.ServerReply is { Length: > 0 } reply && reply[0] == '4';

        switch (outcome.Failure)
        {
            case SmtpFailure.RecipientRejected or SmtpFailure.Rejected:
                var error = outcome.ServerReply ?? "rejected";
                if (later && delivery.Attempts + 1 < maxAttempts)
                {
                    await repository.RetryDeliveryAsync(agencyId, delivery.Id, RetryDelay, error, cancellationToken);
                }
                else
                {
                    await repository.MarkFailedAsync(agencyId, delivery.Id, error, cancellationToken);
                }

                return true;

            case SmtpFailure.HostNotFound or SmtpFailure.ConnectionFailed or SmtpFailure.Timeout:
                // A time-out can come from one message, so it counts against the recipient too: it cannot repeat without end.
                if (outcome.Failure == SmtpFailure.Timeout && delivery.Attempts + 1 >= maxAttempts)
                {
                    await repository.MarkFailedAsync(agencyId, delivery.Id, code, cancellationToken);
                }
                else if (outcome.Failure == SmtpFailure.Timeout)
                {
                    await repository.RetryDeliveryAsync(agencyId, delivery.Id, RetryDelay, code, cancellationToken);
                }
                else
                {
                    await repository.ReleaseDeliveryAsync(agencyId, delivery.Id, cancellationToken);
                }

                var failures = await repository.HoldAsync(agencyId, campaignId, RetryDelay, cancellationToken);
                if (failures >= maxAttempts)
                {
                    await StopAsync(campaign, code, outcome.ServerReply, cancellationToken);
                }
                else
                {
                    logger.LogWarning("Campaign {CampaignId} is waiting: {Problem}", campaignId, code);
                }

                return false;

            default:
                await repository.ReleaseDeliveryAsync(agencyId, delivery.Id, cancellationToken);
                await StopAsync(campaign, code, outcome.ServerReply, cancellationToken);
                return false;
        }
    }

    private static SmtpMessage Compose(
        SendJob job, JsonElement bodyDoc, SendingServer hosting, Delivery delivery, string unsubscribe,
        Func<string, string>? trackLink, string? pixel, IReadOnlyList<EmailImageData> pictures) =>
        new(hosting.FromName, hosting.FromEmail, hosting.ReplyTo, delivery.Email, job.Subject,
            $"{job.BodyText.TrimEnd()}\n\n--\nYou are receiving this email from {hosting.FromName}.\nUnsubscribe: {unsubscribe}\n")
        {
            ToName = delivery.FullName,
            HtmlBody = EmailRenderer.ToHtml(
                job.Subject, job.PreviewText, bodyDoc, unsubscribe, hosting.FromName, trackLink, pixel,
                imageSource: id => pictures.Any(p => p.Id == id) ? $"cid:{EmailImageRules.ContentId(id)}" : null),
            UnsubscribeUrl = unsubscribe,
            InlineImages = [.. pictures.Select(p => new SmtpInlineImage(EmailImageRules.ContentId(p.Id), p.ContentType, p.Data))]
        };

    private async Task StopAsync(ClaimedCampaign campaign, string problem, string? detail, CancellationToken cancellationToken)
    {
        await repository.FailAsync(campaign.AgencyId, campaign.CampaignId, problem, detail, cancellationToken);
        logger.LogWarning("Campaign {CampaignId} stopped: {Problem}", campaign.CampaignId, problem);
    }
}
