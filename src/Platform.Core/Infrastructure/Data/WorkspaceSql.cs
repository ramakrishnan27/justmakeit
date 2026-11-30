namespace Platform.Infrastructure.Data;

/// <summary>
/// A deleted workspace (a product or a client) keeps its rows and everything that belongs to it (017_workspace_soft_delete.sql), so
/// every query that reads or changes what belongs to a workspace leaves a deleted one out with this.
/// </summary>
public static class WorkspaceSql
{
    /// <summary>
    /// A condition that is true when the workspace named by <paramref name="workspaceColumn"/> is not deleted. The argument is a
    /// column written in the calling code, qualified with its table or alias, and never text that was sent.
    /// </summary>
    public static string IsLive(string workspaceColumn) =>
        $"EXISTS (SELECT 1 FROM workspaces live WHERE live.id = {workspaceColumn} AND live.deleted_at IS NULL)";
}
