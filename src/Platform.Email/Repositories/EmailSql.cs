namespace Platform.Email.Repositories;

/// <summary>The two questions every part of the Email channel asks of the database before it writes.</summary>
internal static class EmailSql
{
    /// <summary>Whether this is a product or client of the organization that is not deleted. Parameters: workspaceId, agencyId.</summary>
    public const string WorkspaceExists =
        "SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = @workspaceId AND agency_id = @agencyId AND deleted_at IS NULL)";

    /// <summary>Whether the Site admin enabled Email for the current organization (018_email_hosting.sql).</summary>
    public const string EmailEnabled = "SELECT email_channel_enabled()";
}
