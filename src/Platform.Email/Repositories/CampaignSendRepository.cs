using Dapper;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// The sender's SQL. It acts for an organization and no person. Every change of a campaign's status names the status it starts from,
/// so a campaign somebody stopped is left alone.
/// </summary>
public sealed class CampaignSendRepository(IDbConnectionFactory connections)
    : ICampaignSendRepository, ISuppressionRepository, ITrackingRepository
{
    private const int MaxText = 400;

    /// <summary>The most opens, and the most clicks, kept for one recipient.</summary>
    public const int MaxEventsPerDelivery = 100;

    public async Task<IReadOnlyList<ClaimedCampaign>> ClaimAsync(int limit, int maxLateMinutes, CancellationToken cancellationToken)
    {
        // No organization and no person: the function is the only thing this connection can do anything with.
        await using var connection = await connections.OpenAsync(null, null, cancellationToken);
        return (await connection.QueryAsync<ClaimedCampaign>(new CommandDefinition(
            "SELECT agency_id, campaign_id, email_enabled FROM email_claim_campaigns(@limit, @maxLateMinutes)",
            new { limit, maxLateMinutes },
            cancellationToken: cancellationToken))).AsList();
    }

    public async Task<SendJob?> LoadAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<SendJob>(new CommandDefinition(
            """
            SELECT m.id AS campaign_id, m.workspace_id, (w.deleted_at IS NOT NULL) AS workspace_deleted, m.subject, m.preview_text,
                   m.body_doc::text AS body_doc, m.body_text, (s.prepared_at IS NOT NULL) AS prepared
            FROM campaigns m
            JOIN workspaces w ON w.id = m.workspace_id
            LEFT JOIN campaign_sends s ON s.campaign_id = m.id
            WHERE m.id = @campaignId AND m.agency_id = @agencyId AND m.status = 'sending'
            """,
            new { campaignId, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<SendingServer?> FindServerAsync(Guid agencyId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<SendingServer>(new CommandDefinition(
            """
            SELECT c.id, c.smtp_host, c.smtp_port, c.security, c.username, c.password_encrypted, c.from_name, c.from_email, c.reply_to
            FROM email_hosting_configs c
            WHERE c.agency_id = @agencyId AND c.workspace_id = @workspaceId AND c.is_default
            """,
            new { agencyId, workspaceId },
            cancellationToken: cancellationToken));
    }

    public async Task PrepareAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var parameters = new { agencyId, campaignId };

        // The row is the lock: of two senders, one prepares and the other finds it done.
        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO campaign_sends (agency_id, campaign_id) VALUES (@agencyId, @campaignId)
            ON CONFLICT (campaign_id) DO NOTHING
            """,
            parameters, transaction, cancellationToken: cancellationToken));
        var prepared = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT prepared_at IS NOT NULL FROM campaign_sends WHERE campaign_id = @campaignId FOR UPDATE",
            parameters, transaction, cancellationToken: cancellationToken));
        if (prepared)
        {
            return;
        }

        // From an earlier try: whatever was not received is decided again from the audience as it is now. A 'sent' row stays, and so
        // does one that was interrupted (it may have been received).
        await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE campaign_deliveries SET status = 'skipped'
            WHERE campaign_id = @campaignId AND status <> 'sent' AND error IS DISTINCT FROM 'interrupted'
            """,
            parameters, transaction, cancellationToken: cancellationToken));

        await connection.ExecuteAsync(new CommandDefinition(
            $"""
            INSERT INTO campaign_deliveries (agency_id, workspace_id, campaign_id, email, full_name)
            SELECT @agencyId, m.workspace_id, m.id, r.email, r.full_name
            FROM campaigns m
            CROSS JOIN LATERAL {CampaignSql.RecipientRows("m.workspace_id", "m.audience")} AS r
            WHERE m.id = @campaignId AND m.agency_id = @agencyId
            ON CONFLICT (campaign_id, email) DO UPDATE
               SET status = 'pending', full_name = excluded.full_name, attempts = 0, next_attempt_at = NULL, claimed_at = NULL,
                   error = NULL
             WHERE campaign_deliveries.status = 'skipped'
            """,
            parameters, transaction, cancellationToken: cancellationToken));

        await connection.ExecuteAsync(new CommandDefinition(
            "UPDATE campaign_sends SET prepared_at = now() WHERE campaign_id = @campaignId",
            parameters, transaction, cancellationToken: cancellationToken));
        await transaction.CommitAsync(cancellationToken);
    }

    public async Task FailInterruptedAsync(Guid agencyId, Guid campaignId, TimeSpan olderThan, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE campaign_deliveries SET status = 'failed', error = 'interrupted'
            WHERE campaign_id = @campaignId AND status = 'sending' AND claimed_at < now() - make_interval(secs => @seconds)
            """,
            new { campaignId, seconds = olderThan.TotalSeconds },
            cancellationToken: cancellationToken));
    }

    public async Task<Delivery?> ClaimDeliveryAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);

        // Somebody who unsubscribed since the list was written down is passed over.
        await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE campaign_deliveries d SET status = 'skipped'
            WHERE d.campaign_id = @campaignId AND d.status = 'pending'
              AND (EXISTS (SELECT 1 FROM email_suppressions s WHERE s.workspace_id = d.workspace_id AND s.email = d.email)
                   OR EXISTS (SELECT 1 FROM contacts c
                               WHERE c.workspace_id = d.workspace_id AND c.email = d.email AND c.status = 'unsubscribed'))
            """,
            new { campaignId },
            cancellationToken: cancellationToken));

        return await connection.QuerySingleOrDefaultAsync<Delivery>(new CommandDefinition(
            """
            UPDATE campaign_deliveries SET status = 'sending', claimed_at = now()
            WHERE id = (
                SELECT d.id
                FROM campaign_deliveries d
                JOIN campaigns m ON m.id = d.campaign_id AND m.status = 'sending'
                WHERE d.campaign_id = @campaignId AND d.status = 'pending' AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= now())
                ORDER BY d.attempts, d.email
                LIMIT 1
                FOR UPDATE OF d SKIP LOCKED)
            RETURNING id, email, full_name, attempts
            """,
            new { campaignId },
            cancellationToken: cancellationToken));
    }

    public async Task MarkSentAsync(Guid agencyId, Guid campaignId, Guid deliveryId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE campaign_deliveries SET status = 'sent', sent_at = now(), error = NULL WHERE id = @deliveryId;
            UPDATE campaign_sends SET connection_failures = 0, retry_at = NULL WHERE campaign_id = @campaignId;
            """,
            new { campaignId, deliveryId },
            cancellationToken: cancellationToken));
    }

    public async Task MarkFailedAsync(Guid agencyId, Guid deliveryId, string? error, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            "UPDATE campaign_deliveries SET status = 'failed', attempts = attempts + 1, error = @error WHERE id = @deliveryId",
            new { deliveryId, error = Short(error) },
            cancellationToken: cancellationToken));
    }

    public async Task RetryDeliveryAsync(
        Guid agencyId, Guid deliveryId, TimeSpan after, string? error, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE campaign_deliveries
               SET status = 'pending', attempts = attempts + 1, claimed_at = NULL, error = @error,
                   next_attempt_at = now() + make_interval(secs => @seconds)
             WHERE id = @deliveryId
            """,
            new { deliveryId, error = Short(error), seconds = after.TotalSeconds },
            cancellationToken: cancellationToken));
    }

    public async Task ReleaseDeliveryAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            "UPDATE campaign_deliveries SET status = 'pending', claimed_at = NULL WHERE id = @deliveryId",
            new { deliveryId },
            cancellationToken: cancellationToken));
    }

    public async Task<int> HoldAsync(Guid agencyId, Guid campaignId, TimeSpan baseDelay, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);

        // Each failure in a row waits longer: one, five and fifteen times the base, then the last of these.
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            """
            UPDATE campaign_sends
               SET connection_failures = connection_failures + 1,
                   retry_at = now() + make_interval(secs => @seconds * CASE connection_failures WHEN 0 THEN 1 WHEN 1 THEN 5 ELSE 15 END)
             WHERE campaign_id = @campaignId
            RETURNING connection_failures
            """,
            new { campaignId, seconds = baseDelay.TotalSeconds },
            cancellationToken: cancellationToken));
    }

    public async Task FailAsync(Guid agencyId, Guid campaignId, string problem, string? detail, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            WITH stopped AS (
                UPDATE campaigns SET status = 'failed', updated_at = now()
                WHERE id = @campaignId AND agency_id = @agencyId AND status = 'sending'
                RETURNING id, agency_id
            )
            INSERT INTO campaign_sends (agency_id, campaign_id, problem, detail, finished_at)
            SELECT agency_id, id, @problem, @detail, now() FROM stopped
            ON CONFLICT (campaign_id)
            DO UPDATE SET problem = excluded.problem, detail = excluded.detail, retry_at = NULL, finished_at = now()
            """,
            new { agencyId, campaignId, problem, detail = Short(detail) },
            cancellationToken: cancellationToken));
    }

    public async Task<string?> CompleteAsync(Guid agencyId, Guid campaignId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        return await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            """
            WITH counts AS (
                SELECT count(*) FILTER (WHERE status IN ('pending', 'sending')) AS waiting,
                       count(*) FILTER (WHERE status = 'sent') AS sent,
                       count(*) FILTER (WHERE status = 'failed') AS failed
                FROM campaign_deliveries WHERE campaign_id = @campaignId
            ), done AS (
                UPDATE campaigns m
                   SET status = CASE WHEN counts.sent > 0 THEN 'sent' ELSE 'failed' END, updated_at = now()
                  FROM counts
                 WHERE m.id = @campaignId AND m.agency_id = @agencyId AND m.status = 'sending' AND counts.waiting = 0
                RETURNING m.id, m.status, counts.failed
            ), noted AS (
                UPDATE campaign_sends s
                   SET finished_at = now(), retry_at = NULL, detail = NULL,
                       problem = CASE WHEN done.status = 'sent' THEN NULL
                                      WHEN done.failed > 0 THEN 'all_failed'
                                      ELSE 'no_recipients' END
                  FROM done
                 WHERE s.campaign_id = done.id
            )
            SELECT status FROM done
            """,
            new { campaignId, agencyId },
            cancellationToken: cancellationToken));
    }

    private sealed class LinkRow
    {
        public Guid Id { get; set; }
        public string Url { get; set; } = string.Empty;
    }

    public async Task<IReadOnlyDictionary<string, Guid>> EnsureLinksAsync(
        Guid agencyId, Guid campaignId, Guid workspaceId, IReadOnlyList<string> urls, CancellationToken cancellationToken)
    {
        if (urls.Count == 0)
        {
            return new Dictionary<string, Guid>();
        }

        await using var connection = await OpenAsync(agencyId, cancellationToken);
        var parameters = new { agencyId, campaignId, workspaceId, urls = urls.ToArray() };
        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO campaign_links (agency_id, workspace_id, campaign_id, url)
            SELECT @agencyId, @workspaceId, @campaignId, u FROM unnest(@urls) AS u
            ON CONFLICT (campaign_id, md5(url)) DO NOTHING
            """,
            parameters,
            cancellationToken: cancellationToken));
        var rows = await connection.QueryAsync<LinkRow>(new CommandDefinition(
            "SELECT id, url FROM campaign_links WHERE campaign_id = @campaignId AND agency_id = @agencyId",
            parameters,
            cancellationToken: cancellationToken));
        return rows.ToDictionary(row => row.Url, row => row.Id, StringComparer.Ordinal);
    }

    public async Task MarkTrackedAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO campaign_events (agency_id, delivery_id, kind)
            SELECT agency_id, id, 'tracked' FROM campaign_deliveries WHERE id = @deliveryId AND agency_id = @agencyId
            ON CONFLICT (delivery_id, kind) WHERE kind IN ('tracked', 'unsubscribe') DO NOTHING
            """,
            new { agencyId, deliveryId },
            cancellationToken: cancellationToken));
    }

    public async Task RecordOpenAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO campaign_events (agency_id, delivery_id, kind)
            SELECT d.agency_id, d.id, 'open' FROM campaign_deliveries d
            WHERE d.id = @deliveryId AND d.agency_id = @agencyId
              AND (SELECT count(*) FROM campaign_events e WHERE e.delivery_id = d.id AND e.kind = 'open') < @limit
            """,
            new { agencyId, deliveryId, limit = MaxEventsPerDelivery },
            cancellationToken: cancellationToken));
    }

    public async Task<string?> FollowAsync(Guid agencyId, Guid deliveryId, Guid linkId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        var parameters = new { agencyId, deliveryId, linkId, limit = MaxEventsPerDelivery };
        var url = await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT url FROM campaign_links WHERE id = @linkId AND agency_id = @agencyId",
            parameters,
            cancellationToken: cancellationToken));
        if (url is null)
        {
            return null;
        }

        // The person goes where the link says whether or not the click can still be counted.
        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO campaign_events (agency_id, delivery_id, kind, link_id)
            SELECT d.agency_id, d.id, 'click', @linkId FROM campaign_deliveries d
            WHERE d.id = @deliveryId AND d.agency_id = @agencyId
              AND (SELECT count(*) FROM campaign_events e WHERE e.delivery_id = d.id AND e.kind = 'click') < @limit
            """,
            parameters,
            cancellationToken: cancellationToken));
        return url;
    }

    public async Task<string?> FindAddressAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        return await connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT email FROM campaign_deliveries WHERE id = @deliveryId AND agency_id = @agencyId",
            new { deliveryId, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> UnsubscribeAsync(Guid agencyId, Guid deliveryId, CancellationToken cancellationToken)
    {
        await using var connection = await OpenAsync(agencyId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var parameters = new { deliveryId, agencyId };

        var found = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM campaign_deliveries WHERE id = @deliveryId AND agency_id = @agencyId)",
            parameters, transaction, cancellationToken: cancellationToken));
        if (!found)
        {
            return false;
        }

        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO email_suppressions (agency_id, workspace_id, email)
            SELECT agency_id, workspace_id, lower(email) FROM campaign_deliveries WHERE id = @deliveryId AND agency_id = @agencyId
            ON CONFLICT (workspace_id, email) DO NOTHING;

            UPDATE contacts c SET status = 'unsubscribed', updated_at = now()
              FROM campaign_deliveries d
             WHERE d.id = @deliveryId AND d.agency_id = @agencyId AND c.workspace_id = d.workspace_id AND c.email = lower(d.email)
               AND c.status <> 'unsubscribed';

            INSERT INTO campaign_events (agency_id, delivery_id, kind)
            SELECT agency_id, id, 'unsubscribe' FROM campaign_deliveries WHERE id = @deliveryId AND agency_id = @agencyId
            ON CONFLICT (delivery_id, kind) WHERE kind IN ('tracked', 'unsubscribe') DO NOTHING;
            """,
            parameters, transaction, cancellationToken: cancellationToken));
        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    private Task<Npgsql.NpgsqlConnection> OpenAsync(Guid agencyId, CancellationToken cancellationToken) =>
        connections.OpenAsync(agencyId, null, cancellationToken);

    private static string? Short(string? text) => text is null || text.Length <= MaxText ? text : text[..MaxText];
}
