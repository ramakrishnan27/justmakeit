using Platform.Email.DTOs;
using Platform.Email.Models;

namespace Platform.Email.Interfaces;

/// <summary>
/// The library of ready-made designs in the database: the Site admin's side (every design, whatever its state) and a member's
/// (published ones). Every call goes through a database function that checks who is asking.
/// </summary>
public interface IEmailLibraryRepository
{
    Task<IReadOnlyList<EmailLibraryListRow>> ListAsync(Guid userId, CancellationToken cancellationToken);

    Task<EmailLibraryRow?> GetAsync(Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>The new design's id, or null when the name is taken.</summary>
    Task<Guid?> CreateAsync(Guid userId, EmailLibraryValues values, bool published, CancellationToken cancellationToken);

    Task<EmailLibraryWriteResult> UpdateAsync(
        Guid userId, Guid id, EmailLibraryValues values, DateTimeOffset expectedUpdatedAt, CancellationToken cancellationToken);

    Task<bool> SetPublishedAsync(Guid userId, Guid id, bool published, CancellationToken cancellationToken);

    Task<bool> DeleteAsync(Guid userId, Guid id, CancellationToken cancellationToken);

    Task<Guid> AddImageAsync(Guid userId, string contentType, byte[] data, CancellationToken cancellationToken);

    /// <summary>The canvas layout kept for a design as JSON text, or null when it has none.</summary>
    Task<string?> GetLayoutAsync(Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>Keeps the layout of a design. False when there is no such design.</summary>
    Task<bool> SetLayoutAsync(Guid userId, Guid id, string layout, CancellationToken cancellationToken);

    Task<EmailLibraryImage?> FindImageAsync(Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>Which of these pictures the library holds.</summary>
    Task<IReadOnlyList<Guid>> ExistingImagesAsync(Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken);

    Task<IReadOnlyList<EmailLibraryMemberRow>> ListPublishedAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    Task<EmailLibraryDesign?> FindPublishedAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>The pictures of published designs among these ids, with their bytes.</summary>
    Task<IReadOnlyList<EmailLibraryImage>> PublishedImagesAsync(
        Guid agencyId, Guid userId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken);
}

/// <summary>The Site admin's library: every design and its pictures. Only a Site admin gets this far (the policy, and the database again).</summary>
public interface IEmailLibraryAdminService
{
    Task<IReadOnlyList<LibraryTemplateListItemResponse>> ListAsync(CancellationToken cancellationToken);

    Task<LibraryTemplateResponse> GetAsync(Guid id, CancellationToken cancellationToken);

    Task<LibraryTemplateResponse> CreateAsync(SaveLibraryTemplateRequest request, CancellationToken cancellationToken);

    Task<LibraryTemplateResponse> UpdateAsync(Guid id, SaveLibraryTemplateRequest request, CancellationToken cancellationToken);

    Task SetPublishedAsync(Guid id, bool published, CancellationToken cancellationToken);

    Task DeleteAsync(Guid id, CancellationToken cancellationToken);

    Task<LibraryImageResponse> UploadImageAsync(byte[] data, CancellationToken cancellationToken);

    /// <summary>The canvas layout the Site admin's editor opens again (<c>Layout</c> is null for a design that has none).</summary>
    Task<LibraryLayoutResponse> GetLayoutAsync(Guid id, CancellationToken cancellationToken);

    Task SaveLayoutAsync(Guid id, SaveLibraryLayoutRequest request, CancellationToken cancellationToken);

    Task<EmailLibraryImage> GetImageAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>The HTML of the design, with its pictures inside it.</summary>
    Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken);
}

/// <summary>What a member may do with the library: see the published designs, preview one, and copy one into a product or client.</summary>
public interface IEmailLibraryCatalogService
{
    Task<IReadOnlyList<LibraryDesignResponse>> ListAsync(CancellationToken cancellationToken);

    Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Copies the design's pictures into the product or client and returns the design as a draft. Saves no template.</summary>
    Task<LibraryCopyResponse> CopyAsync(Guid id, CopyLibraryDesignRequest request, CancellationToken cancellationToken);
}
