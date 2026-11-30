using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Settings;

namespace Platform.Email.Services;

/// <summary>
/// AES-256-GCM. The stored bytes are: one version byte, a random 12-byte nonce, the 16-byte tag, then the ciphertext. The AES key is
/// derived from <c>Email:EncryptionKey</c>; the organization and configuration ids are authenticated with the value, so a ciphertext
/// copied to another row (or another organization) fails to open.
/// </summary>
public sealed class SmtpPasswordProtector(IOptions<EmailOptions> options) : ISmtpPasswordProtector
{
    private const byte Version = 1;
    private const int NonceBytes = 12;
    private const int TagBytes = 16;
    private const int HeaderBytes = 1 + NonceBytes + TagBytes;

    private static readonly byte[] Purpose = Encoding.UTF8.GetBytes("Platform.Email.SmtpPassword.v1");

    public bool IsConfigured => !string.IsNullOrEmpty(options.Value.EncryptionKey);

    public byte[] Protect(string password, Guid agencyId, Guid configId)
    {
        ArgumentException.ThrowIfNullOrEmpty(password);

        var plain = Encoding.UTF8.GetBytes(password);
        var result = new byte[HeaderBytes + plain.Length];
        result[0] = Version;
        var nonce = result.AsSpan(1, NonceBytes);
        RandomNumberGenerator.Fill(nonce);

        using var aes = new AesGcm(Key(), TagBytes);
        aes.Encrypt(nonce, plain, result.AsSpan(HeaderBytes), result.AsSpan(1 + NonceBytes, TagBytes), Context(agencyId, configId));
        CryptographicOperations.ZeroMemory(plain);
        return result;
    }

    public string Unprotect(byte[] protectedPassword, Guid agencyId, Guid configId)
    {
        ArgumentNullException.ThrowIfNull(protectedPassword);
        if (protectedPassword.Length <= HeaderBytes || protectedPassword[0] != Version)
        {
            throw new CryptographicException("The stored password is not in a known format.");
        }

        var plain = new byte[protectedPassword.Length - HeaderBytes];
        using var aes = new AesGcm(Key(), TagBytes);
        aes.Decrypt(
            protectedPassword.AsSpan(1, NonceBytes),
            protectedPassword.AsSpan(HeaderBytes),
            protectedPassword.AsSpan(1 + NonceBytes, TagBytes),
            plain,
            Context(agencyId, configId));

        var password = Encoding.UTF8.GetString(plain);
        CryptographicOperations.ZeroMemory(plain);
        return password;
    }

    private byte[] Key()
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("Email:EncryptionKey is not configured.");
        }

        return HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(options.Value.EncryptionKey), 32, info: Purpose);
    }

    private static byte[] Context(Guid agencyId, Guid configId) => [.. agencyId.ToByteArray(), .. configId.ToByteArray()];
}
