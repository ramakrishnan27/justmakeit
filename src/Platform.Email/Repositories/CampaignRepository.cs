using Dapper;
using Npgsql;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// Campaigns over Dapper and plain SQL. A write into a product or client holds its row (FOR SHARE) while it happens, so a campaign
/// cannot be added to, or scheduled in, one that is being deleted. Every change of status names the status it starts from, so two
/// people acting at once cannot both succeed.
/// </summary>
public sealed class CampaignRepository(IDbConnectionFactory connections)
    : CampaignAccessRepository(connections), ICampaignRepository
{
    public async Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(EmailSql.EmailEnabled, cancellationToken: cancellationToken));
    }

    // What sending did, for a campaign called m. Deliveries are counted, so the numbers can never disagree with them.
    private const string SendColumns =
        "d.sent_count, d.failed_count, d.waiting_count, d.tracked_count, d.opened_count, d.clicked_count, s.problem, s.detail AS problem_detail";

    private const string SendJoins =
        """
        LEFT JOIN campaign_sends s ON s.campaign_id = m.id
        CROSS JOIN LATERAL (
            SELECT count(*) FILTER (WHERE x.status = 'sent')::int AS sent_count,
                   count(*) FILTER (WHERE x.status = 'failed')::int AS failed_count,
                   count(*) FILTER (WHERE x.status IN ('pending', 'sending'))::int AS waiting_count,
                   -- The same meanings as the campaign's log: an email sent with tracking in it, and who opened it or followed a link.
                   count(*) FILTER (WHERE x.status = 'sent' AND EXISTS (
                       SELECT 1 FROM campaign_events v WHERE v.delivery_id = x.id AND v.kind = 'tracked'))::int AS tracked_count,
                   count(*) FILTER (WHERE EXISTS (
                       SELECT 1 FROM campaign_events v WHERE v.delivery_id = x.id AND v.kind = 'open'))::int AS opened_count,
                   count(*) FILTER (WHERE EXISTS (
                       SELECT 1 FROM campaign_events v WHERE v.delivery_id = x.id AND v.kind = 'click'))::int AS clicked_count
            FROM campaign_deliveries x WHERE x.campaign_id = m.id) d
        """;

    // A new try starts clean: who has received it stays in campaign_deliveries.
    private const string ForgetSend =
        """
        UPDATE campaign_sends
           SET problem = NULL, detail = NULL, retry_at = NULL, prepared_at = NULL, finished_at = NULL, connection_failures = 0
         WHERE campaign_id = @id
        """;

    private sealed class ChannelCountRow
    {
        public string Channel { get; set; } = string.Empty;
        public int Total { get; set; }
    }

    public async Task<CampaignPage> ListAsync(Guid agencyId, Guid userId, CampaignListQuery query, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);

        // Only fixed text is put into the SQL; every value is a parameter.
        var conditions = new List<string> { "m.agency_id = @agencyId", WorkspaceSql.IsLive("m.workspace_id") };
        var parameters = new DynamicParameters();
        parameters.Add("agencyId", agencyId);
        if (query.WorkspaceId is { } workspaceId)
        {
            conditions.Add("m.workspace_id = @workspaceId");
            parameters.Add("workspaceId", workspaceId);
        }

        if (query.Status is not null)
        {
            conditions.Add("m.status = @status");
            parameters.Add("status", query.Status);
        }

        if (query.From is { } from)
        {
            conditions.Add("m.created_at >= @from");
            parameters.Add("from", from.ToUniversalTime());
        }

        if (query.To is { } to)
        {
            conditions.Add("m.created_at < @to");
            parameters.Add("to", to.ToUniversalTime());
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            // strpos, so a % or an _ means itself.
            conditions.Add(
                "(strpos(lower(m.name), lower(@search)) > 0 OR strpos(lower(m.subject), lower(@search)) > 0 " +
                "OR strpos(lower(m.body_text), lower(@search)) > 0)");
            parameters.Add("search", query.Search.Trim());
        }

        // The tabs' counts ignore the kind, so they stay while a tab is open.
        var withoutChannel = string.Join(" AND ", conditions);
        var counts = (await connection.QueryAsync<ChannelCountRow>(new CommandDefinition(
            $"SELECT m.channel, count(*)::int AS total FROM campaigns m WHERE {withoutChannel} GROUP BY m.channel",
            parameters,
            cancellationToken: cancellationToken))).ToDictionary(row => row.Channel, row => row.Total);

        var channelCounts = CampaignValues.Channels.ToDictionary(channel => channel, channel => counts.GetValueOrDefault(channel));
        var total = query.Channel is null ? counts.Values.Sum() : counts.GetValueOrDefault(query.Channel);
        channelCounts["all"] = counts.Values.Sum();

        if (query.Channel is not null)
        {
            conditions.Add("m.channel = @channel");
            parameters.Add("channel", query.Channel);
        }

        parameters.Add("limit", query.PageSize);
        parameters.Add("offset", (query.Page - 1) * query.PageSize);
        var items = (await connection.QueryAsync<CampaignListRow>(new CommandDefinition(
            $"""
            SELECT m.id, m.workspace_id, m.channel, m.name, m.subject, left(m.body_text, 160) AS excerpt, m.status, m.scheduled_at,
                   {CampaignSql.Recipients("m.workspace_id", "m.audience")} AS recipients, m.created_at, m.updated_at,
                   {SendColumns}
            FROM campaigns m
            {SendJoins}
            WHERE {string.Join(" AND ", conditions)}
            ORDER BY m.created_at DESC, m.id DESC
            LIMIT @limit OFFSET @offset
            """,
            parameters,
            cancellationToken: cancellationToken))).AsList();

        return new CampaignPage(items, total, channelCounts);
    }

    public async Task<CampaignRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<CampaignRow>(new CommandDefinition(
            $"""
            SELECT m.id, m.workspace_id, m.channel, m.name, m.subject, m.preview_text, m.body_doc::text AS body_doc, m.body_text,
                   m.audience::text AS audience, m.status, m.scheduled_at,
                   {CampaignSql.Recipients("m.workspace_id", "m.audience")} AS recipients, m.created_at, m.updated_at,
                   {SendColumns}
            FROM campaigns m
            {SendJoins}
            WHERE m.id = @id AND m.agency_id = @agencyId AND {WorkspaceSql.IsLive("m.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<IReadOnlyList<CampaignCalendarRow>> CalendarAsync(
        Guid agencyId, Guid userId, Guid? workspaceId, DateTimeOffset from, DateTimeOffset to, int limit,
        CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);

        // The cast matters: PostgreSQL cannot infer the type of a parameter that is only compared with NULL.
        return (await connection.QueryAsync<CampaignCalendarRow>(new CommandDefinition(
            $"""
            SELECT m.id, m.workspace_id, m.channel, m.name, m.subject, m.status, m.scheduled_at AS at,
                   {CampaignSql.Recipients("m.workspace_id", "m.audience")} AS recipients
            FROM campaigns m
            WHERE m.agency_id = @agencyId
              AND m.status <> 'cancelled'
              AND (@workspaceId::uuid IS NULL OR m.workspace_id = @workspaceId::uuid)
              AND m.scheduled_at >= @from
              AND m.scheduled_at < @to
              AND {WorkspaceSql.IsLive("m.workspace_id")}
            ORDER BY m.scheduled_at, m.id
            LIMIT @limit
            """,
            new { agencyId, workspaceId, from = from.ToUniversalTime(), to = to.ToUniversalTime(), limit },
            cancellationToken: cancellationToken))).AsList();
    }

    public async Task<bool> SetTimeAsync(
        Guid agencyId, Guid userId, Guid id, string status, DateTimeOffset scheduledAt, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);

        // The status is repeated here: a campaign that was unscheduled (or its product deleted) a moment ago is left alone.
        return await connection.ExecuteAsync(new CommandDefinition(
            $"""
            UPDATE campaigns SET scheduled_at = @scheduledAt, updated_by = @userId, updated_at = now()
            WHERE id = @id AND agency_id = @agencyId AND status = @status AND {WorkspaceSql.IsLive("campaigns.workspace_id")}
            """,
            new { id, agencyId, userId, status, scheduledAt = scheduledAt.ToUniversalTime() },
            cancellationToken: cancellationToken)) == 1;
    }

    public async Task<CampaignWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid id, CampaignValuesToSave values, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await CampaignSql.HoldWorkspaceAsync(connection, transaction, agencyId, values.WorkspaceId, cancellationToken))
        {
            return CampaignWriteResult.WorkspaceNotFound;
        }

        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO campaigns
                (id, agency_id, workspace_id, channel, name, subject, preview_text, body_doc, body_text, audience, scheduled_at,
                 created_by, updated_by)
            VALUES
                (@id, @agencyId, @workspaceId, @channel, @name, @subject, @previewText, @bodyDoc, @bodyText, @audience, @scheduledAt,
                 @userId, @userId)
            """,
            Parameters(agencyId, userId, id, values),
            transaction,
            cancellationToken: cancellationToken));

        await transaction.CommitAsync(cancellationToken);
        return CampaignWriteResult.Saved;
    }

    public async Task<CampaignWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, string status, CampaignValuesToSave values, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await CampaignSql.HoldWorkspaceAsync(connection, transaction, agencyId, values.WorkspaceId, cancellationToken))
        {
            return CampaignWriteResult.WorkspaceNotFound;
        }

        var parameters = Parameters(agencyId, userId, id, values);
        parameters.Add("expectedUpdatedAt", expectedUpdatedAt.ToUniversalTime());
        parameters.Add("status", status);
        var changed = await connection.ExecuteAsync(new CommandDefinition(
            $"""
            UPDATE campaigns
               SET workspace_id = @workspaceId, channel = @channel, name = @name, subject = @subject, preview_text = @previewText,
                   body_doc = @bodyDoc, body_text = @bodyText, audience = @audience,
                   scheduled_at = CASE WHEN @status = 'draft' THEN @scheduledAt ELSE campaigns.scheduled_at END,
                   updated_by = @userId, updated_at = now()
             WHERE id = @id AND agency_id = @agencyId AND status = @status AND @status IN ('draft', 'scheduled', 'failed')
               AND (@status = 'draft' OR workspace_id = @workspaceId) AND updated_at = @expectedUpdatedAt
               AND {WorkspaceSql.IsLive("campaigns.workspace_id")}
            """,
            parameters,
            transaction,
            cancellationToken: cancellationToken));

        if (changed != 1)
        {
            return await ExistsAsync(connection, transaction, agencyId, id, cancellationToken)
                ? CampaignWriteResult.Changed
                : CampaignWriteResult.NotFound;
        }

        await transaction.CommitAsync(cancellationToken);
        return CampaignWriteResult.Saved;
    }

    public async Task<CampaignWriteResult> ScheduleAsync(
        Guid agencyId, Guid userId, Guid id, Guid workspaceId, DateTimeOffset scheduledAt, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        // The workspace first and the campaign second, the order in which a deletion takes them.
        if (!await CampaignSql.HoldWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return CampaignWriteResult.WorkspaceNotFound;
        }

        var changed = await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE campaigns
               SET status = 'scheduled', scheduled_at = @scheduledAt, updated_by = @userId, updated_at = now()
             WHERE id = @id AND agency_id = @agencyId AND workspace_id = @workspaceId AND status = 'draft'
               AND updated_at = @expectedUpdatedAt
            """,
            new
            {
                id,
                agencyId,
                userId,
                workspaceId,
                scheduledAt = scheduledAt.ToUniversalTime(),
                expectedUpdatedAt = expectedUpdatedAt.ToUniversalTime()
            },
            transaction,
            cancellationToken: cancellationToken));

        if (changed != 1)
        {
            return await ExistsAsync(connection, transaction, agencyId, id, cancellationToken)
                ? CampaignWriteResult.Changed
                : CampaignWriteResult.NotFound;
        }

        await connection.ExecuteAsync(new CommandDefinition(ForgetSend, new { id }, transaction, cancellationToken: cancellationToken));
        await transaction.CommitAsync(cancellationToken);
        return CampaignWriteResult.Saved;
    }

    public async Task<bool> HasEmailHostingAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM email_hosting_configs WHERE agency_id = @agencyId AND workspace_id = @workspaceId AND is_default)",
            new { agencyId, workspaceId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> UnscheduleAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var changed = await connection.ExecuteAsync(new CommandDefinition(
            $"""
            UPDATE campaigns SET status = 'draft', updated_by = @userId, updated_at = now()
            WHERE id = @id AND agency_id = @agencyId AND status IN ('scheduled', 'sending', 'failed')
              AND {WorkspaceSql.IsLive("campaigns.workspace_id")}
            """,
            new { id, agencyId, userId },
            transaction,
            cancellationToken: cancellationToken));
        if (changed != 1)
        {
            return false;
        }

        await connection.ExecuteAsync(new CommandDefinition(ForgetSend, new { id }, transaction, cancellationToken: cancellationToken));
        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    public async Task<bool> DeleteDraftAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteAsync(new CommandDefinition(
            $"""
            DELETE FROM campaigns
            WHERE id = @id AND agency_id = @agencyId AND status = 'draft' AND {WorkspaceSql.IsLive("campaigns.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken)) == 1;
    }

    public async Task<AudienceOptions> AudienceOptionsAsync(
        Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        var parameters = new { agencyId, workspaceId, audience = new JsonbParameter("{}") };

        var total = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            "SELECT count(*)::int FROM contacts WHERE agency_id = @agencyId AND workspace_id = @workspaceId",
            parameters,
            cancellationToken: cancellationToken));
        var reachable = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"SELECT {CampaignSql.Recipients("@workspaceId", "@audience")}",
            parameters,
            cancellationToken: cancellationToken));

        // One spelling of each value, whatever letter cases the file used, at most 200 of each kind. Counted as recipients are: each
        // address once, never an unsubscribed one, so a number beside a value is what choosing it alone reaches.
        var values = (await connection.QueryAsync<AudienceValueRow>(new CommandDefinition(
            $"""
            SELECT kind, value, contacts
            FROM (
                SELECT k.kind, min(k.value) AS value, count(DISTINCT c.email)::int AS contacts,
                       row_number() OVER (PARTITION BY k.kind ORDER BY count(DISTINCT c.email) DESC, lower(min(k.value))) AS place
                FROM contacts c
                CROSS JOIN LATERAL (VALUES ('location', c.location), ('product', c.product_name), ('client', c.client_name)) AS k (kind, value)
                WHERE c.agency_id = @agencyId AND c.workspace_id = @workspaceId AND c.status = 'active'
                  AND c.email IS NOT NULL AND k.value IS NOT NULL
                  AND {CampaignSql.NotUnsubscribed}
                GROUP BY k.kind, lower(k.value)
            ) grouped
            WHERE place <= 200
            ORDER BY kind, place
            """,
            parameters,
            cancellationToken: cancellationToken))).AsList();

        return new AudienceOptions(total, reachable, values);
    }

    public async Task<int> CountRecipientsAsync(
        Guid agencyId, Guid userId, Guid workspaceId, string audienceJson, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"SELECT {CampaignSql.Recipients("@workspaceId", "@audience")}",
            new { workspaceId, audience = new JsonbParameter(audienceJson) },
            cancellationToken: cancellationToken));
    }

    private static Task<bool> ExistsAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid agencyId, Guid id, CancellationToken cancellationToken) =>
        connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            $"""
            SELECT EXISTS (SELECT 1 FROM campaigns m
                           WHERE m.id = @id AND m.agency_id = @agencyId AND {WorkspaceSql.IsLive("m.workspace_id")})
            """,
            new { id, agencyId },
            transaction,
            cancellationToken: cancellationToken));

    private static DynamicParameters Parameters(Guid agencyId, Guid userId, Guid id, CampaignValuesToSave values)
    {
        var parameters = new DynamicParameters();
        parameters.Add("id", id);
        parameters.Add("agencyId", agencyId);
        parameters.Add("userId", userId);
        parameters.Add("workspaceId", values.WorkspaceId);
        parameters.Add("channel", values.Channel);
        parameters.Add("name", values.Name);
        parameters.Add("subject", values.Subject);
        parameters.Add("previewText", values.PreviewText);
        parameters.Add("bodyDoc", new JsonbParameter(values.BodyDoc));
        parameters.Add("bodyText", values.BodyText);
        parameters.Add("audience", new JsonbParameter(values.Audience));
        parameters.Add("scheduledAt", values.ScheduledAt, System.Data.DbType.DateTimeOffset);
        return parameters;
    }
}
