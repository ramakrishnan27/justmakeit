using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Settings;

namespace Platform.Email.Services;

/// <summary>
/// The organization id, the delivery id and a 16-byte HMAC of both, as base64url (64 characters). The key is derived from
/// <c>Email:EncryptionKey</c>, so changing that key breaks the links of emails already sent. Nothing is stored.
/// </summary>
public sealed class UnsubscribeTokens(IOptions<EmailOptions> options) : IUnsubscribeTokens
{
    private const int IdBytes = 16;
    private const int MacBytes = 16;
    private const int TokenBytes = IdBytes + IdBytes + MacBytes;
    private const int TokenLength = 64;

    private static readonly byte[] Purpose = Encoding.UTF8.GetBytes("Platform.Email.Unsubscribe.v1");

    public string Create(Guid agencyId, Guid deliveryId)
    {
        var bytes = new byte[TokenBytes];
        agencyId.TryWriteBytes(bytes.AsSpan(0, IdBytes));
        deliveryId.TryWriteBytes(bytes.AsSpan(IdBytes, IdBytes));
        Sign(bytes.AsSpan(0, IdBytes * 2), bytes.AsSpan(IdBytes * 2));
        return Base64Url.EncodeToString(bytes);
    }

    public bool TryRead(string token, out Guid agencyId, out Guid deliveryId)
    {
        agencyId = default;
        deliveryId = default;
        if (string.IsNullOrEmpty(options.Value.EncryptionKey) || token is not { Length: TokenLength } || !Base64Url.IsValid(token))
        {
            return false;
        }

        var bytes = new byte[TokenBytes];
        if (!Base64Url.TryDecodeFromChars(token, bytes, out var written) || written != TokenBytes)
        {
            return false;
        }

        Span<byte> expected = stackalloc byte[MacBytes];
        Sign(bytes.AsSpan(0, IdBytes * 2), expected);
        if (!CryptographicOperations.FixedTimeEquals(expected, bytes.AsSpan(IdBytes * 2)))
        {
            return false;
        }

        agencyId = new Guid(bytes.AsSpan(0, IdBytes));
        deliveryId = new Guid(bytes.AsSpan(IdBytes, IdBytes));
        return true;
    }

    private void Sign(ReadOnlySpan<byte> data, Span<byte> mac)
    {
        if (string.IsNullOrEmpty(options.Value.EncryptionKey))
        {
            throw new InvalidOperationException("Email:EncryptionKey is not configured.");
        }

        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(options.Value.EncryptionKey), 32, info: Purpose);
        Span<byte> full = stackalloc byte[32];
        HMACSHA256.HashData(key, data, full);
        full[..MacBytes].CopyTo(mac);
    }
}
