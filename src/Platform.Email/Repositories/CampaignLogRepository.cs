using Dapper;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// The campaign log, read from the deliveries and their events. The caller has already read the campaign for this organization; the
/// organization is written into each query again, and row-level security applies.
/// </summary>
public sealed class CampaignLogRepository(IDbConnectionFactory connections) : ICampaignLogRepository
{
    // One line per recipient of the campaign, with what its events add up to.
    private const string Recipients =
        """
        (SELECT d.id, d.email, d.full_name, d.status, d.error, d.sent_at,
                COALESCE(e.tracked, false) AS tracked,
                COALESCE(e.opens, 0) AS opens, e.first_opened_at, e.last_opened_at,
                COALESCE(e.clicks, 0) AS clicks, e.first_clicked_at, e.last_clicked_at, e.unsubscribed_at
         FROM campaign_deliveries d
         LEFT JOIN (
             SELECT v.delivery_id,
                    bool_or(v.kind = 'tracked') AS tracked,
                    count(*) FILTER (WHERE v.kind = 'open')::int AS opens,
                    min(v.created_at) FILTER (WHERE v.kind = 'open') AS first_opened_at,
                    max(v.created_at) FILTER (WHERE v.kind = 'open') AS last_opened_at,
                    count(*) FILTER (WHERE v.kind = 'click')::int AS clicks,
                    min(v.created_at) FILTER (WHERE v.kind = 'click') AS first_clicked_at,
                    max(v.created_at) FILTER (WHERE v.kind = 'click') AS last_clicked_at,
                    min(v.created_at) FILTER (WHERE v.kind = 'unsubscribe') AS unsubscribed_at
             FROM campaign_events v
             JOIN campaign_deliveries own ON own.id = v.delivery_id AND own.campaign_id = @campaignId
             GROUP BY v.delivery_id) e ON e.delivery_id = d.id
         WHERE d.campaign_id = @campaignId AND d.agency_id = @agencyId) AS r
        """;

    public async Task<CampaignLogData> ReadAsync(
        Guid agencyId, Guid userId, Guid campaignId, CampaignLogQuery query, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

        var parameters = new DynamicParameters();
        parameters.Add("agencyId", agencyId);
        parameters.Add("campaignId", campaignId);

        var summary = await connection.QuerySingleAsync<CampaignLogCounts>(new CommandDefinition(
            $"""
            SELECT count(*)::int AS recipients,
                   count(*) FILTER (WHERE r.status = 'sent')::int AS sent,
                   count(*) FILTER (WHERE r.status = 'failed')::int AS failed,
                   count(*) FILTER (WHERE r.status IN ('pending', 'sending'))::int AS waiting,
                   count(*) FILTER (WHERE r.status = 'skipped')::int AS skipped,
                   count(*) FILTER (WHERE r.tracked AND r.status = 'sent')::int AS tracked,
                   count(*) FILTER (WHERE r.opens > 0)::int AS opened,
                   count(*) FILTER (WHERE r.clicks > 0)::int AS clicked,
                   count(*) FILTER (WHERE r.unsubscribed_at IS NOT NULL)::int AS unsubscribed
            FROM {Recipients}
            """,
            parameters,
            cancellationToken: cancellationToken));

        var links = (await connection.QueryAsync<CampaignLogLinkRow>(new CommandDefinition(
            """
            SELECT l.url, count(v.id)::int AS clicks, count(DISTINCT v.delivery_id)::int AS recipients
            FROM campaign_links l
            LEFT JOIN campaign_events v ON v.link_id = l.id AND v.kind = 'click'
            WHERE l.campaign_id = @campaignId AND l.agency_id = @agencyId
            GROUP BY l.id, l.url
            ORDER BY count(v.id) DESC, l.url
            LIMIT 100
            """,
            parameters,
            cancellationToken: cancellationToken))).AsList();

        // Only fixed text is put into the SQL; every value is a parameter.
        var conditions = new List<string> { "true" };
        if (query.Status is not null)
        {
            conditions.Add(query.Status == "waiting" ? "r.status IN ('pending', 'sending')" : "r.status = @status");
            parameters.Add("status", query.Status);
        }

        if (query.Activity is not null)
        {
            conditions.Add(query.Activity switch
            {
                "opened" => "r.opens > 0",
                "not_opened" => "r.status = 'sent' AND r.tracked AND r.opens = 0",
                "clicked" => "r.clicks > 0",
                "not_clicked" => "r.status = 'sent' AND r.tracked AND r.clicks = 0",
                _ => "r.unsubscribed_at IS NOT NULL"
            });
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            // strpos, so a % or an _ means itself.
            conditions.Add("(strpos(lower(r.email), lower(@search)) > 0 OR strpos(lower(r.full_name), lower(@search)) > 0)");
            parameters.Add("search", query.Search.Trim());
        }

        if (query.From is { } from)
        {
            conditions.Add("r.sent_at >= @from");
            parameters.Add("from", from.ToUniversalTime());
        }

        if (query.To is { } to)
        {
            conditions.Add("r.sent_at < @to");
            parameters.Add("to", to.ToUniversalTime());
        }

        var where = string.Join(" AND ", conditions);
        var total = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"SELECT count(*)::int FROM {Recipients} WHERE {where}", parameters, cancellationToken: cancellationToken));

        parameters.Add("limit", query.PageSize);
        parameters.Add("offset", (query.Page - 1) * query.PageSize);
        var items = (await connection.QueryAsync<CampaignLogRow>(new CommandDefinition(
            $"""
            SELECT r.id, r.email, r.full_name, r.status, r.error, r.sent_at, r.tracked, r.opens, r.first_opened_at, r.last_opened_at,
                   r.clicks, r.first_clicked_at, r.last_clicked_at, r.unsubscribed_at
            FROM {Recipients}
            WHERE {where}
            ORDER BY r.email, r.id
            LIMIT @limit OFFSET @offset
            """,
            parameters,
            cancellationToken: cancellationToken))).AsList();

        return new CampaignLogData(summary, links, items, total);
    }
}
