using Dapper;
using Npgsql;
using Platform.Auth.Interfaces;
using Platform.Auth.Models;
using Platform.Helpers.Exceptions;
using Platform.Infrastructure.Data;

namespace Platform.Auth.Repositories;

public sealed class WorkspaceRepository(IDbConnectionFactory connections) : IWorkspaceRepository
{
    public async Task<IReadOnlyList<WorkspaceRecord>> ListAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        // The agency filter is written out even though row-level security enforces it as well.
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        var rows = await connection.QueryAsync<WorkspaceRecord>(new CommandDefinition(
            "SELECT id, agency_id, name, created_at FROM workspaces WHERE agency_id = @agencyId AND deleted_at IS NULL ORDER BY created_at, id",
            new { agencyId },
            cancellationToken: cancellationToken));
        return rows.AsList();
    }

    public async Task<IReadOnlyList<WorkspaceRecord>> ListDeletedAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        var rows = await connection.QueryAsync<WorkspaceRecord>(new CommandDefinition(
            """
            SELECT id, agency_id, name, created_at, deleted_at FROM workspaces
            WHERE agency_id = @agencyId AND deleted_at IS NOT NULL
            ORDER BY deleted_at DESC, id
            """,
            new { agencyId },
            cancellationToken: cancellationToken));
        return rows.AsList();
    }

    public async Task InsertAsync(WorkspaceRecord workspace, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(workspace.AgencyId, userId, cancellationToken);
        await connection.ExecuteAsync(new CommandDefinition(
            "INSERT INTO workspaces (id, agency_id, name, created_at) VALUES (@Id, @AgencyId, @Name, @CreatedAt)",
            workspace,
            cancellationToken: cancellationToken));
    }

    public async Task<WorkspaceDeletionPreviewRecord?> GetDeletionPreviewAsync(
        Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<WorkspaceDeletionPreviewRecord>(new CommandDefinition(
            """
            SELECT d.scheduled_posts, d.publishing_posts
            FROM workspaces w CROSS JOIN LATERAL workspace_deletion_preview(w.id) d
            WHERE w.id = @workspaceId AND w.agency_id = @agencyId AND w.deleted_at IS NULL
            """,
            new { workspaceId, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<int> SoftDeleteAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        try
        {
            // The function works on the organization of the connection only, and does the whole deletion in this one statement.
            return await connection.ExecuteScalarAsync<int>(new CommandDefinition(
                "SELECT workspace_soft_delete(@workspaceId)",
                new { workspaceId },
                cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (IsRule(exception, "workspace_not_found"))
        {
            throw new NotFoundException("That workspace was not found.", "workspace_not_found");
        }
        catch (PostgresException exception) when (IsRule(exception, "last_workspace"))
        {
            throw new ConflictException("An organization keeps at least one workspace, so the last one cannot be deleted.", "last_workspace");
        }
        catch (PostgresException exception) when (IsRule(exception, "workspace_publishing"))
        {
            throw new ConflictException("A post is being published right now. Try again in a few minutes.", "workspace_publishing");
        }
    }

    public async Task<bool> RestoreAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        var restored = await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE workspaces SET deleted_at = NULL, deleted_by = NULL
            WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NOT NULL
            """,
            new { workspaceId, agencyId },
            cancellationToken: cancellationToken));
        return restored == 1;
    }

    /// <summary>A rule the database function enforces: it raises P0001 with a short code as the message.</summary>
    private static bool IsRule(PostgresException exception, string code) =>
        exception.SqlState == PostgresErrorCodes.RaiseException && exception.MessageText == code;
}
