using Dapper;
using Platform.Email.Interfaces;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// The canvas layouts over Dapper and plain SQL. Only fixed text is put into the SQL (which table, by kind); every value is a
/// parameter. A layout is written with an INSERT ... SELECT from its template or campaign, which row-level security filters to the
/// caller's own organization, so a layout cannot be attached to somebody else's email, and a deleted product or client is left out.
/// </summary>
public sealed class EmailLayoutRepository(IDbConnectionFactory connections) : IEmailLayoutRepository
{
    public async Task<string?> GetAsync(Guid agencyId, Guid userId, EmailLayoutKind kind, Guid ownerId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        var (table, key) = Names(kind);
        return await connection.QuerySingleOrDefaultAsync<string?>(new CommandDefinition(
            $"SELECT layout_doc::text FROM {table} WHERE {key} = @ownerId AND agency_id = @agencyId",
            new { ownerId, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> SetAsync(
        Guid agencyId, Guid userId, EmailLayoutKind kind, Guid ownerId, string layout, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        var (table, key) = Names(kind);
        var source = kind == EmailLayoutKind.Template ? "email_templates" : "campaigns";
        const string alias = "t";

        return await connection.ExecuteAsync(new CommandDefinition(
            $"""
            INSERT INTO {table} ({key}, agency_id, layout_doc, updated_by)
            SELECT {alias}.id, {alias}.agency_id, @layout, @userId
            FROM {source} {alias}
            WHERE {alias}.id = @ownerId AND {alias}.agency_id = @agencyId AND {WorkspaceSql.IsLive($"{alias}.workspace_id")}
            ON CONFLICT ({key}) DO UPDATE
               SET layout_doc = EXCLUDED.layout_doc, updated_by = EXCLUDED.updated_by, updated_at = now()
            """,
            new { ownerId, agencyId, userId, layout = new JsonbParameter(layout) },
            cancellationToken: cancellationToken)) == 1;
    }

    public async Task CopyAsync(
        Guid agencyId, Guid userId, EmailLayoutKind kind, Guid fromId, Guid toId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        var (table, key) = Names(kind);
        await connection.ExecuteAsync(new CommandDefinition(
            $"""
            INSERT INTO {table} ({key}, agency_id, layout_doc, updated_by)
            SELECT @toId, l.agency_id, l.layout_doc, @userId
            FROM {table} l
            WHERE l.{key} = @fromId AND l.agency_id = @agencyId
            ON CONFLICT ({key}) DO NOTHING
            """,
            new { fromId, toId, agencyId, userId },
            cancellationToken: cancellationToken));
    }

    private static (string Table, string Key) Names(EmailLayoutKind kind) => kind switch
    {
        EmailLayoutKind.Template => ("email_template_layouts", "template_id"),
        EmailLayoutKind.Campaign => ("campaign_layouts", "campaign_id"),
        _ => throw new ArgumentOutOfRangeException(nameof(kind))
    };
}
