using Dapper;
using Npgsql;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// The email hosting configurations. Writes to one workspace take turns by locking its row, which is how "exactly one default
/// whenever there is any" holds when two people save at once.
/// </summary>
public sealed class EmailHostingRepository(IDbConnectionFactory connections) : IEmailHostingRepository
{
    private const string Columns =
        "c.id, c.workspace_id, c.name, c.smtp_host, c.smtp_port, c.security, c.username, c.from_name, c.from_email, c.reply_to, " +
        "c.is_default, c.created_at, c.updated_at";

    public async Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            EmailSql.WorkspaceExists,
            new { workspaceId, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            EmailSql.EmailEnabled, cancellationToken: cancellationToken));
    }

    public async Task<IReadOnlyList<EmailHostingRow>> ListAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return (await connection.QueryAsync<EmailHostingRow>(new CommandDefinition(
            $"""
            SELECT {Columns}
            FROM email_hosting_configs c
            WHERE c.agency_id = @agencyId AND c.workspace_id = @workspaceId AND {WorkspaceSql.IsLive("c.workspace_id")}
            ORDER BY c.is_default DESC, lower(c.name), c.id
            """,
            new { agencyId, workspaceId },
            cancellationToken: cancellationToken))).AsList();
    }

    public async Task<EmailHostingRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<EmailHostingRow>(new CommandDefinition(
            $"""
            SELECT {Columns}
            FROM email_hosting_configs c
            WHERE c.id = @id AND c.agency_id = @agencyId AND {WorkspaceSql.IsLive("c.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<byte[]?> FindPasswordAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<byte[]?>(new CommandDefinition(
            $"""
            SELECT c.password_encrypted
            FROM email_hosting_configs c
            WHERE c.id = @id AND c.agency_id = @agencyId AND {WorkspaceSql.IsLive("c.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<EmailHostingWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, EmailHostingValues values, byte[] password, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await LockWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return EmailHostingWriteResult.WorkspaceNotFound;
        }

        if (await NameTakenAsync(connection, transaction, workspaceId, values.Name, exceptId: id, cancellationToken))
        {
            return EmailHostingWriteResult.NameTaken;
        }

        var first = !await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM email_hosting_configs WHERE workspace_id = @workspaceId)",
            new { workspaceId }, transaction, cancellationToken: cancellationToken));
        var isDefault = first || values.MakeDefault;
        if (isDefault && !first)
        {
            await ClearDefaultAsync(connection, transaction, workspaceId, exceptId: id, cancellationToken);
        }

        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO email_hosting_configs
                (id, agency_id, workspace_id, name, smtp_host, smtp_port, security, username, password_encrypted,
                 from_name, from_email, reply_to, is_default, created_by, updated_by)
            VALUES
                (@id, @agencyId, @workspaceId, @name, @host, @port, @security, @username, @password,
                 @fromName, @fromEmail, @replyTo, @isDefault, @userId, @userId)
            """,
            new
            {
                id,
                agencyId,
                workspaceId,
                name = values.Name,
                host = values.Host,
                port = values.Port,
                security = values.Security.ToDb(),
                username = values.Username,
                password,
                fromName = values.FromName,
                fromEmail = values.FromEmail,
                replyTo = values.ReplyTo,
                isDefault,
                userId
            },
            transaction,
            cancellationToken: cancellationToken));

        await transaction.CommitAsync(cancellationToken);
        return EmailHostingWriteResult.Saved;
    }

    public async Task<EmailHostingWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, EmailHostingValues values, byte[]? password, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await LockWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return EmailHostingWriteResult.WorkspaceNotFound;
        }

        if (await NameTakenAsync(connection, transaction, workspaceId, values.Name, exceptId: id, cancellationToken))
        {
            return EmailHostingWriteResult.NameTaken;
        }

        if (values.MakeDefault)
        {
            // Undone with the rest if the update below matches nothing: the transaction is then never committed.
            await ClearDefaultAsync(connection, transaction, workspaceId, exceptId: id, cancellationToken);
        }

        // The casts: PostgreSQL cannot tell the type of a parameter that is null and only tested for null.
        var changed = await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE email_hosting_configs
               SET name = @name, smtp_host = @host, smtp_port = @port, security = @security, username = @username,
                   password_encrypted = coalesce(@password::bytea, password_encrypted),
                   from_name = @fromName, from_email = @fromEmail, reply_to = @replyTo,
                   is_default = is_default OR @makeDefault,
                   updated_by = @userId, updated_at = now()
             WHERE id = @id AND agency_id = @agencyId AND workspace_id = @workspaceId
               AND (@password::bytea IS NOT NULL OR (smtp_host = @host AND smtp_port = @port AND username = @username))
            """,
            new
            {
                id,
                agencyId,
                workspaceId,
                name = values.Name,
                host = values.Host,
                port = values.Port,
                security = values.Security.ToDb(),
                username = values.Username,
                password,
                fromName = values.FromName,
                fromEmail = values.FromEmail,
                replyTo = values.ReplyTo,
                makeDefault = values.MakeDefault,
                userId
            },
            transaction,
            cancellationToken: cancellationToken));

        if (changed == 0)
        {
            var exists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
                "SELECT EXISTS (SELECT 1 FROM email_hosting_configs WHERE id = @id AND workspace_id = @workspaceId)",
                new { id, workspaceId }, transaction, cancellationToken: cancellationToken));
            return exists ? EmailHostingWriteResult.PasswordRequired : EmailHostingWriteResult.NotFound;
        }

        await transaction.CommitAsync(cancellationToken);
        return EmailHostingWriteResult.Saved;
    }

    public async Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        var workspaceId = await connection.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            "SELECT workspace_id FROM email_hosting_configs WHERE id = @id AND agency_id = @agencyId",
            new { id, agencyId }, transaction, cancellationToken: cancellationToken));
        if (workspaceId is null || !await LockWorkspaceAsync(connection, transaction, agencyId, workspaceId.Value, cancellationToken))
        {
            return false;
        }

        var wasDefault = await connection.ExecuteScalarAsync<bool?>(new CommandDefinition(
            "DELETE FROM email_hosting_configs WHERE id = @id AND agency_id = @agencyId RETURNING is_default",
            new { id, agencyId }, transaction, cancellationToken: cancellationToken));
        if (wasDefault is null)
        {
            return false;
        }

        if (wasDefault.Value)
        {
            await connection.ExecuteAsync(new CommandDefinition(
                """
                UPDATE email_hosting_configs SET is_default = true
                 WHERE id = (SELECT id FROM email_hosting_configs WHERE workspace_id = @workspaceId ORDER BY created_at, id LIMIT 1)
                """,
                new { workspaceId }, transaction, cancellationToken: cancellationToken));
        }

        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    /// <summary>
    /// Holds the workspace row until the transaction ends, so writes to one workspace take turns and a deletion of the workspace
    /// waits. False for a workspace that is deleted, unknown or another organization's. Not FOR UPDATE, which would also stop every
    /// insert that merely refers to the workspace.
    /// </summary>
    private static async Task<bool> LockWorkspaceAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid agencyId, Guid workspaceId, CancellationToken cancellationToken)
    {
        var found = await connection.ExecuteScalarAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM workspaces WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NULL FOR NO KEY UPDATE",
            new { workspaceId, agencyId }, transaction, cancellationToken: cancellationToken));
        return found is not null;
    }

    private static Task<bool> NameTakenAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid workspaceId, string name, Guid exceptId, CancellationToken cancellationToken) =>
        connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM email_hosting_configs WHERE workspace_id = @workspaceId AND lower(name) = lower(@name) AND id <> @exceptId)",
            new { workspaceId, name, exceptId }, transaction, cancellationToken: cancellationToken));

    private static Task ClearDefaultAsync(
        NpgsqlConnection connection, NpgsqlTransaction transaction, Guid workspaceId, Guid exceptId, CancellationToken cancellationToken) =>
        connection.ExecuteAsync(new CommandDefinition(
            "UPDATE email_hosting_configs SET is_default = false WHERE workspace_id = @workspaceId AND is_default AND id <> @exceptId",
            new { workspaceId, exceptId }, transaction, cancellationToken: cancellationToken));
}
