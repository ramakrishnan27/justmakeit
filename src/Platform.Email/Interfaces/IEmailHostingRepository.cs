using Platform.Email.Models;

namespace Platform.Email.Interfaces;

/// <summary>The SQL behind email hosting. Every method leaves out deleted workspaces.</summary>
public interface IEmailHostingRepository
{
    Task<bool> WorkspaceExistsAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    /// <summary>Whether the Site admin enabled the Email platform for the organization.</summary>
    Task<bool> IsEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken);

    /// <summary>The default first, then by name.</summary>
    Task<IReadOnlyList<EmailHostingRow>> ListAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken);

    Task<EmailHostingRow?> FindAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>The stored, still encrypted, password. Only sending needs it.</summary>
    Task<byte[]?> FindPasswordAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);

    /// <summary>Adds one. The first of a workspace is the default whatever was asked.</summary>
    Task<EmailHostingWriteResult> InsertAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, EmailHostingValues values, byte[] password, CancellationToken cancellationToken);

    /// <summary>
    /// Changes one. A null <paramref name="password"/> keeps the stored one, and is accepted only while the server, port and user
    /// name stay what they are, so a stored password is never handed to another server.
    /// </summary>
    Task<EmailHostingWriteResult> UpdateAsync(
        Guid agencyId, Guid userId, Guid workspaceId, Guid id, EmailHostingValues values, byte[]? password, CancellationToken cancellationToken);

    /// <summary>Removes one. When it was the default, the oldest that is left becomes the default. False when there was nothing to remove.</summary>
    Task<bool> DeleteAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken);
}
