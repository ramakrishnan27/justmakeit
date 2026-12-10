using Platform.Contact.DTOs;

namespace Platform.Contact.Interfaces;

/// <summary>The customers of each product or client: reading needs <c>contacts.view</c>, changing them <c>contacts.manage</c>.</summary>
public interface IContactService
{
    Task<ContactListResponse> ListAsync(ContactListQuery query, CancellationToken cancellationToken);

    Task<ContactImportResponse> ImportAsync(Guid? workspaceId, Stream file, long length, CancellationToken cancellationToken);

    Task<ContactResponse> AddAsync(SaveContactRequest request, CancellationToken cancellationToken);

    Task<ContactResponse> UpdateAsync(Guid id, SaveContactRequest request, CancellationToken cancellationToken);

    Task DeleteAsync(Guid id, CancellationToken cancellationToken);
}
