using Platform.Contact.DTOs;
using Platform.Contact.Models;

namespace Platform.Contact.Interfaces;

// Every method opens a connection for the organization and user it is given, so row-level security applies, writes the organization
// into each WHERE as well, and leaves out what belongs to a deleted product or client.

public interface IContactRepository
{
    /// <summary>Whether the organization is a company or an agency: an individual creator has no contacts.</summary>
    Task<bool> OrganizationHasContactsAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    Task<ContactPage> ListAsync(Guid agencyId, Guid userId, ContactListQuery query, CancellationToken cancellationToken);

    /// <summary>
    /// Adds the rows, or updates the ones whose UID the product or client already has, all or nothing. A contact that is
    /// unsubscribed stays unsubscribed. Null when there is no such product or client.
    /// </summary>
    Task<ContactImportCounts?> ImportAsync(
        Guid agencyId, Guid userId, Guid workspaceId, IReadOnlyList<ContactValues> rows, CancellationToken cancellationToken);

    Task<ContactRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>Adds one contact. Unlike the upload it never changes an existing one.</summary>
    Task<ContactWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, ContactValues values, CancellationToken cancellationToken);

    /// <summary>Writes only if nobody saved since <paramref name="expectedUpdatedAt"/>.</summary>
    Task<ContactWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid id, ContactValues values, DateTimeOffset expectedUpdatedAt,
        CancellationToken cancellationToken);

    Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);
}
