using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace Platform.Email.Services;

/// <summary>
/// Ids and a 16-byte HMAC of them, as base64url: the secret part of the links written into emails. Each kind of link has a purpose of
/// its own, so a token of one kind is refused as another. The key is derived from <c>Email:EncryptionKey</c>, so changing that key
/// breaks the links of emails already sent. Nothing is stored.
/// </summary>
internal static class SignedIds
{
    private const int IdBytes = 16;
    private const int MacBytes = 16;

    public static string Create(string secret, string purpose, params Guid[] ids)
    {
        if (string.IsNullOrEmpty(secret))
        {
            throw new InvalidOperationException("Email:EncryptionKey is not configured.");
        }

        var bytes = new byte[(ids.Length * IdBytes) + MacBytes];
        for (var i = 0; i < ids.Length; i++)
        {
            ids[i].TryWriteBytes(bytes.AsSpan(i * IdBytes, IdBytes));
        }

        Sign(secret, purpose, bytes.AsSpan(0, ids.Length * IdBytes), bytes.AsSpan(ids.Length * IdBytes));
        return Base64Url.EncodeToString(bytes);
    }

    /// <summary>The <paramref name="count"/> ids of a token, or false for anything this server did not make for this purpose.</summary>
    public static bool TryRead(string secret, string purpose, string token, int count, out Guid[] ids)
    {
        ids = [];
        var length = (count * IdBytes) + MacBytes;
        if (string.IsNullOrEmpty(secret) || token is null || token.Length != Base64Url.GetEncodedLength(length) || !Base64Url.IsValid(token))
        {
            return false;
        }

        var bytes = new byte[length];
        if (!Base64Url.TryDecodeFromChars(token, bytes, out var written) || written != length)
        {
            return false;
        }

        Span<byte> expected = stackalloc byte[MacBytes];
        Sign(secret, purpose, bytes.AsSpan(0, count * IdBytes), expected);
        if (!CryptographicOperations.FixedTimeEquals(expected, bytes.AsSpan(count * IdBytes)))
        {
            return false;
        }

        ids = new Guid[count];
        for (var i = 0; i < count; i++)
        {
            ids[i] = new Guid(bytes.AsSpan(i * IdBytes, IdBytes));
        }

        return true;
    }

    private static void Sign(string secret, string purpose, ReadOnlySpan<byte> data, Span<byte> mac)
    {
        var key = HKDF.DeriveKey(
            HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(secret), 32, info: Encoding.UTF8.GetBytes(purpose));
        Span<byte> full = stackalloc byte[32];
        HMACSHA256.HashData(key, data, full);
        full[..MacBytes].CopyTo(mac);
    }
}
