using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Settings;

namespace Platform.Email.Services;

/// <summary>The unsubscribe link: the organization and the delivery, signed (see <see cref="SignedIds"/>), 64 characters.</summary>
public sealed class UnsubscribeTokens(IOptions<EmailOptions> options) : IUnsubscribeTokens
{
    // Written into emails already sent: never changed.
    private const string Purpose = "Platform.Email.Unsubscribe.v1";

    public string Create(Guid agencyId, Guid deliveryId) => SignedIds.Create(options.Value.EncryptionKey, Purpose, agencyId, deliveryId);

    public bool TryRead(string token, out Guid agencyId, out Guid deliveryId)
    {
        var read = SignedIds.TryRead(options.Value.EncryptionKey, Purpose, token, 2, out var ids);
        (agencyId, deliveryId) = read ? (ids[0], ids[1]) : (Guid.Empty, Guid.Empty);
        return read;
    }
}
