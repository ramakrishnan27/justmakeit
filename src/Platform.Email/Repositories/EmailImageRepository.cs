using Dapper;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>The pictures of emails over Dapper and plain SQL. Every query is for the current organization (row-level security does it too).</summary>
public sealed class EmailImageRepository(IDbConnectionFactory connections) : IEmailImageRepository
{
    public async Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            EmailSql.WorkspaceExists, new { workspaceId, agencyId }, cancellationToken: cancellationToken));
    }

    public async Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(EmailSql.EmailEnabled, cancellationToken: cancellationToken));
    }

    public async Task InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, string contentType, byte[] data, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO email_images (id, agency_id, workspace_id, content_type, byte_size, data, created_by)
            VALUES (@id, @agencyId, @workspaceId, @contentType, @size, @data, @userId)
            """,
            new { id, agencyId, workspaceId, contentType, size = data.Length, data, userId },
            cancellationToken: cancellationToken));
    }

    public async Task<EmailImageData?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<EmailImageData>(new CommandDefinition(
            $"""
            SELECT i.id, i.workspace_id, i.content_type, i.data
            FROM email_images i
            WHERE i.id = @id AND i.agency_id = @agencyId AND {WorkspaceSql.IsLive("i.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<IReadOnlyList<Guid>> ExistingAsync(
        Guid agencyId, Guid userId, Guid workspaceId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return (await connection.QueryAsync<Guid>(new CommandDefinition(
            "SELECT id FROM email_images WHERE agency_id = @agencyId AND workspace_id = @workspaceId AND id = ANY(@ids)",
            new { agencyId, workspaceId, ids = ids.ToArray() },
            cancellationToken: cancellationToken))).AsList();
    }

    public async Task<IReadOnlyList<EmailImageData>> LoadAsync(
        Guid agencyId, Guid? userId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return (await connection.QueryAsync<EmailImageData>(new CommandDefinition(
            "SELECT id, workspace_id, content_type, data FROM email_images WHERE agency_id = @agencyId AND id = ANY(@ids)",
            new { agencyId, ids = ids.ToArray() },
            cancellationToken: cancellationToken))).AsList();
    }
}
