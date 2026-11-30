namespace Platform.Email.Interfaces;

/// <summary>
/// Encrypts SMTP passwords for storage. A protected value belongs to one configuration of one organization: moved to another row
/// it no longer opens.
/// </summary>
public interface ISmtpPasswordProtector
{
    /// <summary>Whether a key is configured. Without one nothing can be protected, and nothing is ever stored in the clear.</summary>
    bool IsConfigured { get; }

    byte[] Protect(string password, Guid agencyId, Guid configId);

    /// <summary>For sending. Throws <see cref="System.Security.Cryptography.CryptographicException"/> for a value that was changed or moved.</summary>
    string Unprotect(byte[] protectedPassword, Guid agencyId, Guid configId);
}
