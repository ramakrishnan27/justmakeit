using Platform.Email.Models;
using Platform.Helpers.ContentList;

namespace Platform.Email.Interfaces;

// Every method opens a connection for the organization and user it is given, so row-level security applies, writes the organization
// into each WHERE as well, and leaves out the templates of a deleted product or client.

/// <summary>The email templates of the organization.</summary>
public interface IEmailTemplateRepository
{
    Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    /// <summary>The templates of one product or client, or of all of them, most recently changed first.</summary>
    Task<EmailTemplatePage> ListAsync(
        Guid agencyId, Guid userId, Guid? workspaceId, int limit, int offset, CancellationToken cancellationToken);

    /// <summary>For Content Studio's list: filtered, newest made first, and how many match.</summary>
    Task<(IReadOnlyList<EmailContentItem> Items, int TotalCount)> ListForContentAsync(
        Guid agencyId, Guid userId, EmailContentQuery query, CancellationToken cancellationToken);

    Task<EmailTemplateRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    Task<EmailTemplateWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, EmailTemplateValues values, CancellationToken cancellationToken);

    /// <summary>Writes only if nobody saved since <paramref name="expectedUpdatedAt"/>.</summary>
    Task<EmailTemplateWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, EmailTemplateValues values, DateTimeOffset expectedUpdatedAt, CancellationToken cancellationToken);

    /// <summary>False when there was no such template.</summary>
    Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);
}
