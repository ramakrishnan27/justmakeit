using Dapper;
using Npgsql;

namespace Platform.Contact.Repositories;

/// <summary>What the contact repository asks about a product or client. A deleted one counts as not there.</summary>
internal static class ContactSql
{
    /// <summary>Parameters: workspaceId, agencyId.</summary>
    public const string WorkspaceExists =
        "SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NULL)";

    /// <summary>
    /// Holds the row of a product or client of the organization that is not deleted until the transaction ends. False when there is
    /// none. Whoever holds it is the only one adding or changing its contacts, so two cannot both add the same customer.
    /// </summary>
    public static async Task<bool> HoldWorkspaceAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        Guid agencyId,
        Guid workspaceId,
        CancellationToken cancellationToken) =>
        await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM workspaces WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NULL FOR NO KEY UPDATE",
            new { workspaceId, agencyId },
            transaction,
            cancellationToken: cancellationToken)) is not null;
}
