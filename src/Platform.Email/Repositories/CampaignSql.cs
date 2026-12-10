using Dapper;
using Npgsql;

namespace Platform.Email.Repositories;

/// <summary>
/// The SQL of campaigns that is used in several places. It reads the <c>contacts</c> table, which Platform.Contact writes: a change
/// to that table's columns or statuses has to be made here (and in CampaignRepository and CampaignSendRepository) too.
/// </summary>
internal static class CampaignSql
{
    /// <summary>
    /// How many email addresses an audience reaches. The two arguments are column or parameter names written in the calling code,
    /// never text that was sent. Row-level security limits the contacts to the current organization.
    /// </summary>
    public static string Recipients(string workspace, string audience) =>
        $"""
        (SELECT count(DISTINCT c.email)::int FROM contacts c
          WHERE {Audience(workspace, audience)})
        """;

    /// <summary>The same recipients as rows (email, full_name), one per address: what the sender writes down.</summary>
    public static string RecipientRows(string workspace, string audience) =>
        $"""
        (SELECT DISTINCT ON (c.email) c.email, c.full_name FROM contacts c
          WHERE {Audience(workspace, audience)}
          ORDER BY c.email, c.updated_at DESC, c.id)
        """;

    /// <summary>An address that nothing may be sent to. <c>c</c> is the contact.</summary>
    public const string NotUnsubscribed =
        """
        NOT EXISTS (SELECT 1 FROM contacts u
                     WHERE u.workspace_id = c.workspace_id AND u.email = c.email AND u.status = 'unsubscribed')
        AND NOT EXISTS (SELECT 1 FROM email_suppressions x WHERE x.workspace_id = c.workspace_id AND x.email = c.email)
        """;

    // The one definition of who a campaign is for: the active contacts of the workspace that have an email address and match every
    // list of the audience that is not empty, never an address that is unsubscribed on any row of that workspace or unsubscribed by
    // a link.
    private static string Audience(string workspace, string audience) =>
        $"""
        c.workspace_id = {workspace} AND c.status = 'active' AND c.email IS NOT NULL
            AND {Matches("c.location", audience, "locations")}
            AND {Matches("c.product_name", audience, "productNames")}
            AND {Matches("c.client_name", audience, "clientNames")}
            AND {NotUnsubscribed}
        """;

    private static string Matches(string column, string audience, string list) =>
        $"""
        (COALESCE(jsonb_array_length(({audience})::jsonb -> '{list}'), 0) = 0
         OR lower({column}) IN (SELECT lower(v) FROM jsonb_array_elements_text(({audience})::jsonb -> '{list}') AS v))
        """;

    /// <summary>
    /// Holds the row of a product or client of the organization that is not deleted until the transaction ends. False when there is
    /// none.
    /// </summary>
    public static async Task<bool> HoldWorkspaceAsync(
        NpgsqlConnection connection,
        NpgsqlTransaction transaction,
        Guid agencyId,
        Guid workspaceId,
        CancellationToken cancellationToken) =>
        await connection.QuerySingleOrDefaultAsync<Guid?>(new CommandDefinition(
            "SELECT id FROM workspaces WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NULL FOR SHARE",
            new { workspaceId, agencyId },
            transaction,
            cancellationToken: cancellationToken)) is not null;
}
