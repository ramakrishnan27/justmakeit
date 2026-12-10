using System.Data;
using Dapper;
using Npgsql;
using NpgsqlTypes;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>The customers over Dapper and plain SQL. Contact details are never logged.</summary>
public sealed class ContactRepository(IDbConnectionFactory connections)
    : CampaignAccessRepository(connections), IContactRepository
{
    public async Task<ContactPage> ListAsync(Guid agencyId, Guid userId, ContactListQuery query, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);

        // Only fixed text is put into the SQL; every value is a parameter.
        var conditions = new List<string>
        {
            "c.agency_id = @agencyId", "c.workspace_id = @workspaceId", WorkspaceSql.IsLive("c.workspace_id")
        };
        var parameters = new DynamicParameters();
        parameters.Add("agencyId", agencyId);
        parameters.Add("workspaceId", query.WorkspaceId!.Value);
        if (query.Status is not null)
        {
            conditions.Add("c.status = @status");
            parameters.Add("status", query.Status);
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            conditions.Add(
                "(strpos(lower(c.full_name), lower(@search)) > 0 OR strpos(c.email, lower(@search)) > 0 " +
                "OR strpos(c.mobile, @search) > 0 OR strpos(lower(c.uid), lower(@search)) > 0 " +
                "OR strpos(lower(c.location), lower(@search)) > 0)");
            parameters.Add("search", query.Search.Trim());
        }

        var where = string.Join(" AND ", conditions);
        var total = await connection.ExecuteScalarAsync<int>(new CommandDefinition(
            $"SELECT count(*)::int FROM contacts c WHERE {where}", parameters, cancellationToken: cancellationToken));

        parameters.Add("limit", query.PageSize);
        parameters.Add("offset", (query.Page - 1) * query.PageSize);
        var items = (await connection.QueryAsync<ContactRow>(new CommandDefinition(
            $"""
            SELECT c.id, c.workspace_id, c.uid, c.full_name, c.email, c.mobile, c.location, c.product_name, c.client_name, c.status,
                   c.created_at, c.updated_at
            FROM contacts c
            WHERE {where}
            ORDER BY c.updated_at DESC, lower(c.full_name), c.id
            LIMIT @limit OFFSET @offset
            """,
            parameters,
            cancellationToken: cancellationToken))).AsList();

        return new ContactPage(items, total);
    }

    public async Task<ContactImportCounts?> ImportAsync(
        Guid agencyId, Guid userId, Guid workspaceId, IReadOnlyList<ContactValues> rows, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await CampaignSql.HoldWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return null;
        }

        // One statement for the whole file. The rows are in UID order, so two uploads at once cannot wait for each other.
        var ordered = rows.OrderBy(row => row.Uid, StringComparer.Ordinal).ToList();
        var inserted = (await connection.QueryAsync<bool>(new CommandDefinition(
            """
            INSERT INTO contacts
                (agency_id, workspace_id, uid, full_name, email, mobile, location, product_name, client_name, status,
                 created_by, updated_by)
            SELECT @agencyId, @workspaceId, r.uid, r.full_name, r.email, r.mobile, r.location, r.product_name, r.client_name, r.status,
                   @userId, @userId
            FROM unnest(@uids, @names, @emails, @mobiles, @locations, @products, @clients, @statuses)
                 AS r (uid, full_name, email, mobile, location, product_name, client_name, status)
            ON CONFLICT (workspace_id, uid) DO UPDATE SET
                full_name = EXCLUDED.full_name,
                email = EXCLUDED.email,
                mobile = EXCLUDED.mobile,
                location = EXCLUDED.location,
                product_name = EXCLUDED.product_name,
                client_name = EXCLUDED.client_name,
                -- A file never subscribes a person again.
                status = CASE WHEN contacts.status = 'unsubscribed' THEN contacts.status ELSE EXCLUDED.status END,
                updated_by = EXCLUDED.updated_by,
                updated_at = now()
            RETURNING (xmax = 0)
            """,
            new
            {
                agencyId,
                workspaceId,
                userId,
                uids = new TextArray(ordered.Select(row => row.Uid)),
                names = new TextArray(ordered.Select(row => row.FullName)),
                emails = new TextArray(ordered.Select(row => row.Email)),
                mobiles = new TextArray(ordered.Select(row => row.Mobile)),
                locations = new TextArray(ordered.Select(row => row.Location)),
                products = new TextArray(ordered.Select(row => row.ProductName)),
                clients = new TextArray(ordered.Select(row => row.ClientName)),
                statuses = new TextArray(ordered.Select(row => row.Status))
            },
            transaction,
            cancellationToken: cancellationToken))).AsList();

        await transaction.CommitAsync(cancellationToken);
        var added = inserted.Count(isNew => isNew);
        return new ContactImportCounts(added, inserted.Count - added);
    }

    public async Task<ContactRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<ContactRow>(new CommandDefinition(
            $"""
            SELECT c.id, c.workspace_id, c.uid, c.full_name, c.email, c.mobile, c.location, c.product_name, c.client_name, c.status,
                   c.created_at, c.updated_at
            FROM contacts c
            WHERE c.id = @id AND c.agency_id = @agencyId AND {WorkspaceSql.IsLive("c.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<ContactWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, ContactValues values, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await CampaignSql.HoldWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return ContactWriteResult.WorkspaceNotFound;
        }

        try
        {
            await connection.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO contacts
                    (id, agency_id, workspace_id, uid, full_name, email, mobile, location, product_name, client_name, status,
                     created_by, updated_by)
                VALUES
                    (@id, @agencyId, @workspaceId, @uid, @fullName, @email, @mobile, @location, @productName, @clientName, @status,
                     @userId, @userId)
                """,
                new
                {
                    id,
                    agencyId,
                    workspaceId,
                    userId,
                    values.Uid,
                    values.FullName,
                    values.Email,
                    values.Mobile,
                    values.Location,
                    values.ProductName,
                    values.ClientName,
                    values.Status
                },
                transaction,
                cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return ContactWriteResult.UidTaken;
        }

        await transaction.CommitAsync(cancellationToken);
        return ContactWriteResult.Saved;
    }

    public async Task<ContactWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, ContactValues values, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);

        int changed;
        try
        {
            changed = await connection.ExecuteAsync(new CommandDefinition(
                $"""
                UPDATE contacts
                   SET uid = @uid, full_name = @fullName, email = @email, mobile = @mobile, location = @location,
                       product_name = @productName, client_name = @clientName, status = @status,
                       updated_by = @userId, updated_at = now()
                 WHERE id = @id AND agency_id = @agencyId AND updated_at = @expectedUpdatedAt
                   AND {WorkspaceSql.IsLive("contacts.workspace_id")}
                """,
                new
                {
                    id,
                    agencyId,
                    userId,
                    expectedUpdatedAt = expectedUpdatedAt.ToUniversalTime(),
                    values.Uid,
                    values.FullName,
                    values.Email,
                    values.Mobile,
                    values.Location,
                    values.ProductName,
                    values.ClientName,
                    values.Status
                },
                cancellationToken: cancellationToken));
        }
        catch (PostgresException exception) when (exception.SqlState == PostgresErrorCodes.UniqueViolation)
        {
            return ContactWriteResult.UidTaken;
        }

        if (changed == 1)
        {
            return ContactWriteResult.Saved;
        }

        var exists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            $"""
            SELECT EXISTS (SELECT 1 FROM contacts c
                           WHERE c.id = @id AND c.agency_id = @agencyId AND {WorkspaceSql.IsLive("c.workspace_id")})
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
        return exists ? ContactWriteResult.Changed : ContactWriteResult.NotFound;
    }

    public async Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await Connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteAsync(new CommandDefinition(
            $"""
            DELETE FROM contacts
            WHERE id = @id AND agency_id = @agencyId AND {WorkspaceSql.IsLive("contacts.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken)) == 1;
    }

    // Dapper would expand a list into one parameter per value; this passes one whole text[]. A class, not a struct: Dapper cannot
    // emit parameter code for a struct that implements the interface.
    private sealed class TextArray(IEnumerable<string> values) : SqlMapper.ICustomQueryParameter
    {
        private readonly string[] _values = [.. values];

        public void AddParameter(IDbCommand command, string name) =>
            command.Parameters.Add(new NpgsqlParameter(name, NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = _values });
    }
}
