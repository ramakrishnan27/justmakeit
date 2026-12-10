using Dapper;
using Npgsql;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.Exceptions;
using Platform.Infrastructure.Data;

namespace Platform.Email.Repositories;

/// <summary>
/// The library of designs over Dapper, always through the database functions of <c>025_email_library.sql</c>: the application role has
/// no privilege on the tables. A Site admin acts for a user and no organization; a member acts for both. The functions check who is
/// asking, and a refusal (42501) becomes a 403 here; a taken name (the unique index) becomes a 409.
/// </summary>
public sealed class EmailLibraryRepository(IDbConnectionFactory connections) : IEmailLibraryRepository
{
    private const string UniqueName = "ux_email_library_name";

    public async Task<IReadOnlyList<EmailLibraryListRow>> ListAsync(Guid userId, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, async connection => (await connection.QueryAsync<EmailLibraryListRow>(new CommandDefinition(
            """
            SELECT id, name, description, subject, preview_text, is_published, created_at, updated_at
            FROM site_admin_email_library_list()
            """,
            cancellationToken: cancellationToken))).AsList(), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<EmailLibraryRow?> GetAsync(Guid userId, Guid id, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, connection => connection.QuerySingleOrDefaultAsync<EmailLibraryRow>(new CommandDefinition(
            """
            SELECT id, name, description, subject, preview_text, body_doc, body_text, is_published, created_at, updated_at
            FROM site_admin_email_library_get(@id)
            """,
            new { id },
            cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<Guid?> CreateAsync(Guid userId, EmailLibraryValues values, bool published, CancellationToken cancellationToken)
    {
        try
        {
            return await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<Guid>(new CommandDefinition(
                """
                SELECT site_admin_email_library_create(@Name, @Description, @Subject, @PreviewText, @BodyDoc, @BodyText, @published)
                """,
                new { values.Name, values.Description, values.Subject, values.PreviewText, values.BodyDoc, values.BodyText, published },
                cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);
        }
        catch (ConflictException)
        {
            return null;
        }
    }

    public async Task<EmailLibraryWriteResult> UpdateAsync(
        Guid userId, Guid id, EmailLibraryValues values, DateTimeOffset expectedUpdatedAt, CancellationToken cancellationToken)
    {
        try
        {
            var result = await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<string>(new CommandDefinition(
                """
                SELECT site_admin_email_library_update(@id, @Name, @Description, @Subject, @PreviewText, @BodyDoc, @BodyText, @expectedUpdatedAt)
                """,
                new { id, values.Name, values.Description, values.Subject, values.PreviewText, values.BodyDoc, values.BodyText, expectedUpdatedAt },
                cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);
            return result switch
            {
                "saved" => EmailLibraryWriteResult.Saved,
                "changed" => EmailLibraryWriteResult.Changed,
                _ => EmailLibraryWriteResult.NotFound
            };
        }
        catch (ConflictException)
        {
            return EmailLibraryWriteResult.NameTaken;
        }
    }

    public async Task<bool> SetPublishedAsync(Guid userId, Guid id, bool published, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT site_admin_email_library_set_published(@id, @published)",
            new { id, published },
            cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<bool> DeleteAsync(Guid userId, Guid id, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT site_admin_email_library_delete(@id)",
            new { id },
            cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<Guid> AddImageAsync(Guid userId, string contentType, byte[] data, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<Guid>(new CommandDefinition(
            "SELECT site_admin_email_library_add_image(@contentType, @data)",
            new { contentType, data },
            cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<string?> GetLayoutAsync(Guid userId, Guid id, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<string?>(new CommandDefinition(
            "SELECT site_admin_email_library_layout_get(@id)",
            new { id },
            cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<bool> SetLayoutAsync(Guid userId, Guid id, string layout, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, connection => connection.ExecuteScalarAsync<bool>(new CommandDefinition(
            "SELECT site_admin_email_library_layout_set(@id, @layout)",
            new { id, layout },
            cancellationToken: cancellationToken)), siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<EmailLibraryImage?> FindImageAsync(Guid userId, Guid id, CancellationToken cancellationToken) =>
        await RunAsync(null, userId, async connection =>
        {
            var found = await connection.QuerySingleOrDefaultAsync<EmailLibraryImage>(new CommandDefinition(
                "SELECT @id AS id, content_type, data FROM site_admin_email_library_image(@id)",
                new { id },
                cancellationToken: cancellationToken));
            return found;
        }, siteAdmin: true, cancellationToken: cancellationToken);

    public async Task<IReadOnlyList<Guid>> ExistingImagesAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        return await RunAsync(null, userId, async connection => (await connection.QueryAsync<Guid>(new CommandDefinition(
            "SELECT id FROM site_admin_email_library_images_exist(@ids)",
            new { ids = ids.ToArray() },
            cancellationToken: cancellationToken))).AsList(), siteAdmin: true, cancellationToken: cancellationToken);
    }

    public async Task<IReadOnlyList<EmailLibraryMemberRow>> ListPublishedAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken) =>
        await RunAsync(agencyId, userId, async connection => (await connection.QueryAsync<EmailLibraryMemberRow>(new CommandDefinition(
            "SELECT id, name, description, subject, preview_text, updated_at FROM member_email_library_list()",
            cancellationToken: cancellationToken))).AsList(), siteAdmin: false, cancellationToken: cancellationToken);

    public async Task<EmailLibraryDesign?> FindPublishedAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken) =>
        await RunAsync(agencyId, userId, connection => connection.QuerySingleOrDefaultAsync<EmailLibraryDesign>(new CommandDefinition(
            "SELECT id, name, description, subject, preview_text, body_doc FROM member_email_library_get(@id)",
            new { id },
            cancellationToken: cancellationToken)), siteAdmin: false, cancellationToken: cancellationToken);

    public async Task<IReadOnlyList<EmailLibraryImage>> PublishedImagesAsync(
        Guid agencyId, Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken)
    {
        if (ids.Count == 0)
        {
            return [];
        }

        return await RunAsync(agencyId, userId, async connection => (await connection.QueryAsync<EmailLibraryImage>(new CommandDefinition(
            "SELECT id, content_type, data FROM member_email_library_images(@ids)",
            new { ids = ids.ToArray() },
            cancellationToken: cancellationToken))).AsList(), siteAdmin: false, cancellationToken: cancellationToken);
    }

    private async Task<T> RunAsync<T>(Guid? agencyId, Guid userId, Func<NpgsqlConnection, Task<T>> work, bool siteAdmin, CancellationToken cancellationToken)
    {
        await using var connection = await connections.OpenAsync(agencyId, userId, cancellationToken);
        try
        {
            return await work(connection);
        }
        catch (PostgresException exception) when (Translate(exception, siteAdmin) is { } translated)
        {
            throw translated;
        }
    }

    /// <summary>A refusal by the function (42501), or a name that is taken. Anything else is not ours.</summary>
    private static AppException? Translate(PostgresException exception, bool siteAdmin)
    {
        if (exception.SqlState == PostgresErrorCodes.InsufficientPrivilege)
        {
            return siteAdmin
                ? new ForbiddenException("Site admin access is required.", "not_site_admin")
                : new ForbiddenException("Your role is not allowed to use the email designs.", "insufficient_permission");
        }

        return exception.SqlState == PostgresErrorCodes.UniqueViolation && exception.ConstraintName == UniqueName
            ? new ConflictException("There is already a design with that name.", "library_template_exists")
            : null;
    }
}
