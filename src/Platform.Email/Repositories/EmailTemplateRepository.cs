using Dapper;
using Npgsql;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.ContentList;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// The email templates over Dapper and plain SQL. A write into a product or client holds its row (FOR SHARE) while it happens, so a
/// template cannot be added to one that is being deleted. The name's uniqueness is the table's own index, so two people adding the
/// same name at once cannot both succeed.
/// </summary>
public sealed class EmailTemplateRepository(IDbConnectionFactory connections) : IEmailTemplateRepository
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

    public async Task<EmailTemplatePage> ListAsync(
        Guid agencyId, Guid userId, Guid? workspaceId, int limit, int offset, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

        // The cast: PostgreSQL cannot tell the type of a parameter that is null and only tested for null.
        var predicate =
            $"t.agency_id = @agencyId AND (@workspaceId::uuid IS NULL OR t.workspace_id = @workspaceId) AND {WorkspaceSql.IsLive("t.workspace_id")}";

        var total = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"SELECT count(*)::int FROM email_templates t WHERE {predicate}",
            new { agencyId, workspaceId },
            cancellationToken: cancellationToken));
        var items = (await connection.QueryAsync<EmailTemplateListRow>(new CommandDefinition(
            $"""
            SELECT t.id, t.workspace_id, t.name, t.subject, t.preview_text, left(t.body_text, 160) AS excerpt, t.created_at, t.updated_at
            FROM email_templates t
            WHERE {predicate}
            ORDER BY t.updated_at DESC, t.id
            LIMIT @limit OFFSET @offset
            """,
            new { agencyId, workspaceId, limit, offset },
            cancellationToken: cancellationToken))).AsList();

        return new EmailTemplatePage(items, total);
    }

    private sealed class ContentRow
    {
        public Guid Id { get; set; }
        public Guid WorkspaceId { get; set; }
        public string Name { get; set; } = string.Empty;
        public string Subject { get; set; } = string.Empty;
        public DateTimeOffset CreatedAt { get; set; }
        public DateTimeOffset UpdatedAt { get; set; }
    }

    public async Task<(IReadOnlyList<EmailContentItem> Items, int TotalCount)> ListForContentAsync(
        Guid agencyId, Guid userId, EmailContentQuery query, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

        // Only fixed text is put into the SQL; every value is a parameter.
        var conditions = new List<string> { "t.agency_id = @agencyId", WorkspaceSql.IsLive("t.workspace_id") };
        var parameters = new DynamicParameters();
        parameters.Add("agencyId", agencyId);
        if (query.WorkspaceId is { } workspaceId)
        {
            conditions.Add("t.workspace_id = @workspaceId");
            parameters.Add("workspaceId", workspaceId);
        }

        if (query.From is { } from)
        {
            conditions.Add("t.created_at >= @from");
            parameters.Add("from", from);
        }

        if (query.To is { } to)
        {
            conditions.Add("t.created_at < @to");
            parameters.Add("to", to);
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            // strpos, so a % or an _ means itself.
            conditions.Add(
                "(strpos(lower(t.name), lower(@search)) > 0 OR strpos(lower(t.subject), lower(@search)) > 0 " +
                "OR strpos(lower(t.body_text), lower(@search)) > 0)");
            parameters.Add("search", query.Search.Trim());
        }

        var where = string.Join(" AND ", conditions);
        var total = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"SELECT count(*)::int FROM email_templates t WHERE {where}", parameters, cancellationToken: cancellationToken));
        if (query.Take <= 0 || total == 0)
        {
            return ([], total);
        }

        parameters.Add("take", query.Take);
        var rows = await connection.QueryAsync<ContentRow>(new CommandDefinition(
            $"""
            SELECT t.id, t.workspace_id, t.name, t.subject, t.created_at, t.updated_at
            FROM email_templates t
            WHERE {where}
            ORDER BY t.created_at DESC, t.id DESC
            LIMIT @take
            """,
            parameters,
            cancellationToken: cancellationToken));
        var items = rows
            .Select(row => new EmailContentItem(row.Id, row.WorkspaceId, row.Name, row.Subject, row.CreatedAt, row.UpdatedAt))
            .ToList();
        return (items, total);
    }

    public async Task<EmailTemplateRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<EmailTemplateRow>(new CommandDefinition(
            $"""
            SELECT t.id, t.workspace_id, t.name, t.subject, t.preview_text, t.body_doc::text AS body_doc, t.body_text, t.created_at, t.updated_at
            FROM email_templates t
            WHERE t.id = @id AND t.agency_id = @agencyId AND {WorkspaceSql.IsLive("t.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<EmailTemplateWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, EmailTemplateValues values, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        var workspace = await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM workspaces WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NULL FOR SHARE",
            new { workspaceId, agencyId },
            transaction,
            cancellationToken: cancellationToken));
        if (workspace is null)
        {
            return EmailTemplateWriteResult.WorkspaceNotFound;
        }

        try
        {
            await connection.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO email_templates
                    (id, agency_id, workspace_id, name, subject, preview_text, body_doc, body_text, created_by, updated_by)
                VALUES
                    (@id, @agencyId, @workspaceId, @name, @subject, @previewText, @bodyDoc, @bodyText, @userId, @userId)
                """,
                new
                {
                    id,
                    agencyId,
                    workspaceId,
                    name = values.Name,
                    subject = values.Subject,
                    previewText = values.PreviewText,
                    bodyDoc = new JsonbParameter(values.BodyDoc),
                    bodyText = values.BodyText,
                    userId
                },
                transaction,
                cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return EmailTemplateWriteResult.NameTaken;
        }

        await transaction.CommitAsync(cancellationToken);
        return EmailTemplateWriteResult.Saved;
    }

    public async Task<EmailTemplateWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, EmailTemplateValues values, DateTimeOffset expectedUpdatedAt, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

        int changed;
        try
        {
            changed = await connection.ExecuteAsync(new CommandDefinition(
                $"""
                UPDATE email_templates
                   SET name = @name, subject = @subject, preview_text = @previewText, body_doc = @bodyDoc, body_text = @bodyText,
                       updated_by = @userId, updated_at = now()
                 WHERE id = @id AND agency_id = @agencyId AND updated_at = @expectedUpdatedAt
                   AND {WorkspaceSql.IsLive("email_templates.workspace_id")}
                """,
                new
                {
                    id,
                    agencyId,
                    name = values.Name,
                    subject = values.Subject,
                    previewText = values.PreviewText,
                    bodyDoc = new JsonbParameter(values.BodyDoc),
                    bodyText = values.BodyText,
                    userId,
                    expectedUpdatedAt
                },
                cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return EmailTemplateWriteResult.NameTaken;
        }

        if (changed == 1)
        {
            return EmailTemplateWriteResult.Saved;
        }

        var exists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            $"""
            SELECT EXISTS (SELECT 1 FROM email_templates t
                           WHERE t.id = @id AND t.agency_id = @agencyId AND {WorkspaceSql.IsLive("t.workspace_id")})
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
        return exists ? EmailTemplateWriteResult.Changed : EmailTemplateWriteResult.NotFound;
    }

    public async Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteAsync(new CommandDefinition(
            $"""
            DELETE FROM email_templates
            WHERE id = @id AND agency_id = @agencyId AND {WorkspaceSql.IsLive("email_templates.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken)) == 1;
    }
}
