using Platform.Email.Models;

namespace Platform.Email.Interfaces;

public interface IEmailImageRepository
{
    Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    Task InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, string contentType, byte[] data, CancellationToken cancellationToken);

    /// <summary>One picture with its bytes. Null when it is not this organization's, or its product or client was deleted.</summary>
    Task<EmailImageData?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>Which of these pictures belong to this product or client (no bytes).</summary>
    Task<IReadOnlyList<Guid>> ExistingAsync(
        Guid agencyId, Guid userId, Guid workspaceId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken);

    /// <summary>The pictures of an organization with their bytes, for building an email. <paramref name="userId"/> is null for the sender.</summary>
    Task<IReadOnlyList<EmailImageData>> LoadAsync(
        Guid agencyId, Guid? userId, IReadOnlyCollection<Guid> ids, CancellationToken cancellationToken);
}

public interface IEmailImageService
{
    /// <summary>Stores a picture for a product or client. The type comes from the bytes, never from what the caller says it is.</summary>
    Task<EmailImageResponse> UploadAsync(Guid? workspaceId, byte[] data, CancellationToken cancellationToken);

    Task<EmailImageData> GetAsync(Guid id, CancellationToken cancellationToken);
}
