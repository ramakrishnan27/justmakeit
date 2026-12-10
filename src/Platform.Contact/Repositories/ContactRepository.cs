using System.Data;
using Dapper;
using Npgsql;
using NpgsqlTypes;
using Platform.Contact.DTOs;
using Platform.Contact.Interfaces;
using Platform.Contact.Models;
using Platform.Infrastructure.Data;

namespace Platform.Contact.Repositories;

/// <summary>The customers over Dapper and plain SQL. Contact details are never logged.</summary>
public sealed class ContactRepository(IDbConnectionFactory connections) : IContactRepository
{
    // What a contact does not have is stored as NULL and read as an empty string. The table is "c".
    private const string SelectColumns =
        """
        c.id, c.workspace_id, c.full_name, COALESCE(c.email, '') AS email, COALESCE(c.mobile, '') AS mobile,
        COALESCE(c.location, '') AS location, COALESCE(c.product_name, '') AS product_name,
        COALESCE(c.client_name, '') AS client_name, c.status, c.created_at, c.updated_at
        """;

    public async Task<bool> OrganizationHasContactsAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT EXISTS (SELECT 1 FROM agencies WHERE id = @agencyId AND business_model <> 'creator')",
            new { agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            ContactSql.WorkspaceExists, new { workspaceId, agencyId }, cancellationToken: cancellationToken));
    }

    public async Task<ContactPage> ListAsync(Guid agencyId, Guid userId, ContactListQuery query, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);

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
                "OR strpos(c.mobile, @search) > 0 " +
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
            SELECT {SelectColumns}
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
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await ContactSql.HoldWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return null;
        }

        var stored = await connection.QueryAsync<ContactKeyRow>(new CommandDefinition(
            """
            SELECT id, full_name, COALESCE(email, '') AS email, COALESCE(mobile, '') AS mobile
            FROM contacts
            WHERE agency_id = @agencyId AND workspace_id = @workspaceId
            ORDER BY updated_at DESC, id
            """,
            new { agencyId, workspaceId },
            transaction,
            cancellationToken: cancellationToken));
        var (changed, added) = ContactIdentity.Sort(stored, rows);

        // One statement for all the changes and one for all the new contacts, however long the file is.
        var updated = 0;
        if (changed.Count > 0)
        {
            var parameters = Columns(agencyId, userId, workspaceId, [.. changed.Select(change => change.Values)]);
            parameters.Add("ids", new UuidArray(changed.Select(change => change.Id)));
            updated = await connection.ExecuteAsync(new CommandDefinition(
                """
                UPDATE contacts c SET
                    full_name = r.full_name,
                    -- An empty cell, or a column the file does not have, keeps what is stored.
                    email = COALESCE(r.email, c.email),
                    mobile = COALESCE(r.mobile, c.mobile),
                    location = COALESCE(r.location, c.location),
                    product_name = COALESCE(r.product_name, c.product_name),
                    client_name = COALESCE(r.client_name, c.client_name),
                    -- A file never subscribes a person again.
                    status = CASE WHEN c.status = 'unsubscribed' THEN c.status ELSE COALESCE(r.status, c.status) END,
                    updated_by = @userId,
                    updated_at = now()
                FROM unnest(@ids, @names, @emails, @mobiles, @locations, @products, @clients, @statuses)
                     AS r (id, full_name, email, mobile, location, product_name, client_name, status)
                WHERE c.id = r.id AND c.agency_id = @agencyId AND c.workspace_id = @workspaceId
                """,
                parameters,
                transaction,
                cancellationToken: cancellationToken));
        }

        var inserted = 0;
        if (added.Count > 0)
        {
            inserted = await connection.ExecuteAsync(new CommandDefinition(
                """
                INSERT INTO contacts
                    (agency_id, workspace_id, full_name, email, mobile, location, product_name, client_name, status,
                     created_by, updated_by)
                SELECT @agencyId, @workspaceId, r.full_name, r.email, r.mobile, r.location, r.product_name, r.client_name,
                       COALESCE(r.status, 'active'), @userId, @userId
                FROM unnest(@names, @emails, @mobiles, @locations, @products, @clients, @statuses)
                     AS r (full_name, email, mobile, location, product_name, client_name, status)
                """,
                Columns(agencyId, userId, workspaceId, added),
                transaction,
                cancellationToken: cancellationToken));
        }

        await transaction.CommitAsync(cancellationToken);
        return new ContactImportCounts(inserted, updated);
    }

    public async Task<ContactRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.QuerySingleOrDefaultAsync<ContactRow>(new CommandDefinition(
            $"""
            SELECT {SelectColumns}
            FROM contacts c
            WHERE c.id = @id AND c.agency_id = @agencyId AND {WorkspaceSql.IsLive("c.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken));
    }

    public async Task<ContactWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, ContactValues values, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        if (!await ContactSql.HoldWorkspaceAsync(connection, transaction, agencyId, workspaceId, cancellationToken))
        {
            return ContactWriteResult.WorkspaceNotFound;
        }

        if (values.Email is not null
            && await EmailTakenAsync(connection, transaction, agencyId, workspaceId, values.Email, id, cancellationToken))
        {
            return ContactWriteResult.EmailTaken;
        }

        await connection.ExecuteAsync(new CommandDefinition(
            """
            INSERT INTO contacts
                (id, agency_id, workspace_id, full_name, email, mobile, location, product_name, client_name, status,
                 created_by, updated_by)
            VALUES
                (@id, @agencyId, @workspaceId, @fullName, @email, @mobile, @location, @productName, @clientName,
                 COALESCE(@status::text, 'active'), @userId, @userId)
            """,
            new
            {
                id,
                agencyId,
                workspaceId,
                userId,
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

        await transaction.CommitAsync(cancellationToken);
        return ContactWriteResult.Saved;
    }

    public async Task<ContactWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, ContactValues values, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        var current = await connection.QuerySingleOrDefaultAsync<ContactRow>(new CommandDefinition(
            $"""
            SELECT {SelectColumns}
            FROM contacts c
            WHERE c.id = @id AND c.agency_id = @agencyId AND {WorkspaceSql.IsLive("c.workspace_id")}
            """,
            new { id, agencyId },
            transaction,
            cancellationToken: cancellationToken));
        if (current is null
            || !await ContactSql.HoldWorkspaceAsync(connection, transaction, agencyId, current.WorkspaceId, cancellationToken))
        {
            return ContactWriteResult.NotFound;
        }

        // Only a new address is looked for: contacts that already share one can still be edited.
        if (values.Email is not null && values.Email != current.Email
            && await EmailTakenAsync(connection, transaction, agencyId, current.WorkspaceId, values.Email, id, cancellationToken))
        {
            return ContactWriteResult.EmailTaken;
        }

        var changed = await connection.ExecuteAsync(new CommandDefinition(
            """
            UPDATE contacts
               SET full_name = @fullName, email = @email, mobile = @mobile, location = @location,
                   product_name = @productName, client_name = @clientName, status = COALESCE(@status::text, status),
                   updated_by = @userId, updated_at = now()
             WHERE id = @id AND agency_id = @agencyId AND updated_at = @expectedUpdatedAt
            """,
            new
            {
                id,
                agencyId,
                userId,
                expectedUpdatedAt = expectedUpdatedAt.ToUniversalTime(),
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

        await transaction.CommitAsync(cancellationToken);
        return changed == 1 ? ContactWriteResult.Saved : ContactWriteResult.Changed;
    }

    public async Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        return await connection.ExecuteAsync(new CommandDefinition(
            $"""
            DELETE FROM contacts
            WHERE id = @id AND agency_id = @agencyId AND {WorkspaceSql.IsLive("contacts.workspace_id")}
            """,
            new { id, agencyId },
            cancellationToken: cancellationToken)) == 1;
    }

    private static Task<bool> EmailTakenAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        Guid agencyId,
        Guid workspaceId,
        string email,
        Guid exceptId,
        CancellationToken cancellationToken) =>
        connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            """
            SELECT EXISTS (SELECT 1 FROM contacts
                           WHERE agency_id = @agencyId AND workspace_id = @workspaceId AND email = @email AND id <> @exceptId)
            """,
            new { agencyId, workspaceId, email, exceptId },
            transaction,
            cancellationToken: cancellationToken));

    // The values of many contacts as one array per column.
    private static DynamicParameters Columns(Guid agencyId, Guid userId, Guid workspaceId, IReadOnlyList<ContactValues> rows)
    {
        var parameters = new DynamicParameters();
        parameters.Add("agencyId", agencyId);
        parameters.Add("userId", userId);
        parameters.Add("workspaceId", workspaceId);
        parameters.Add("names", new TextArray(rows.Select(row => row.FullName)));
        parameters.Add("emails", new TextArray(rows.Select(row => row.Email)));
        parameters.Add("mobiles", new TextArray(rows.Select(row => row.Mobile)));
        parameters.Add("locations", new TextArray(rows.Select(row => row.Location)));
        parameters.Add("products", new TextArray(rows.Select(row => row.ProductName)));
        parameters.Add("clients", new TextArray(rows.Select(row => row.ClientName)));
        parameters.Add("statuses", new TextArray(rows.Select(row => row.Status)));
        return parameters;
    }

    // Dapper would expand a list into one parameter per value; these pass one whole array. Classes, not structs: Dapper cannot
    // emit parameter code for a struct that implements the interface.
    private sealed class TextArray(IEnumerable<string?> values) : SqlMapper.ICustomQueryParameter
    {
        private readonly string?[] _values = [.. values];

        public void AddParameter(IDbCommand command, string name) =>
            command.Parameters.Add(new NpgsqlParameter(name, NpgsqlDbType.Array | NpgsqlDbType.Text) { Value = _values });
    }

    private sealed class UuidArray(IEnumerable<Guid> values) : SqlMapper.ICustomQueryParameter
    {
        private readonly Guid[] _values = [.. values];

        public void AddParameter(IDbCommand command, string name) =>
            command.Parameters.Add(new NpgsqlParameter(name, NpgsqlDbType.Array | NpgsqlDbType.Uuid) { Value = _values });
    }
}
