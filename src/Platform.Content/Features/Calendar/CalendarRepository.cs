using Dapper;
using Platform.Content.Data;
using Platform.Content.Entities;
using Platform.Content.Interfaces;
using Platform.Infrastructure.Data;

namespace Platform.Content.Features.Calendar;

/// <summary>The calendar over Dapper and plain SQL, on a connection scoped to the organization (row-level security).</summary>
public sealed class CalendarRepository(IDbConnectionFactory connections) : ICalendarRepository
{
    public async Task<CalendarRows> ListAsync(
        Guid agencyId, Guid userId, Guid? workspaceId, DateTimeOffset from, DateTimeOffset to, int limit, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

        // The casts matter: PostgreSQL cannot infer the type of a parameter that is only compared with NULL.
        var posts = (await connection.QueryAsync<CalendarRow>(new CommandDefinition(
            $"""
            SELECT p.id, p.workspace_id, p.content_type, p.title, p.excerpt, p.status, COALESCE(p.published_at, p.scheduled_at) AS at
            FROM content_posts p
            WHERE p.agency_id = @agencyId
              AND p.status <> 'archived'
              AND (@workspaceId::uuid IS NULL OR p.workspace_id = @workspaceId::uuid)
              AND COALESCE(p.published_at, p.scheduled_at) >= @from
              AND COALESCE(p.published_at, p.scheduled_at) < @to
              AND {WorkspaceSql.IsLive("p.workspace_id")}
            ORDER BY COALESCE(p.published_at, p.scheduled_at), p.id
            LIMIT @limit
            """,
            new { agencyId, workspaceId, from, to, limit },
            cancellationToken: cancellationToken))).AsList();

        if (posts.Count == 0)
        {
            return new CalendarRows(posts, []);
        }

        var platforms = (await connection.QueryAsync<PostPlatformSummary>(new CommandDefinition(
            """
            SELECT post_id, platform, publish_status FROM content_post_platforms
            WHERE agency_id = @agencyId AND post_id = ANY(@ids)
            ORDER BY platform, id
            """,
            new { agencyId, ids = new PgUuidArray(posts.Select(p => p.Id)) },
            cancellationToken: cancellationToken))).AsList();

        return new CalendarRows(posts, platforms);
    }

    public async Task<bool> SetPlannedDateAsync(
        Guid agencyId, Guid userId, Guid postId, DateTimeOffset plannedAt, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

        // The status is repeated here: a post that was scheduled a moment ago keeps its schedule.
        var changed = await connection.ExecuteAsync(new CommandDefinition(
            $"""
            UPDATE content_posts SET scheduled_at = @plannedAt, updated_by = @userId
            WHERE id = @postId AND agency_id = @agencyId AND status = 'draft'
              AND {WorkspaceSql.IsLive("content_posts.workspace_id")}
            """,
            new { postId, agencyId, userId, plannedAt },
            cancellationToken: cancellationToken));
        return changed == 1;
    }
}
