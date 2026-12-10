using System.Net;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Providers;
using Platform.Email.Settings;

namespace Platform.Email.Services;

/// <summary>The links that tell of opens and clicks, and when they may be written into an email at all.</summary>
public sealed class TrackingTokens(IOptions<EmailOptions> options) : ITrackingTokens
{
    // Written into emails already sent: never changed.
    private const string OpenPurpose = "Platform.Email.Open.v1";
    private const string ClickPurpose = "Platform.Email.Click.v1";

    public string Open(Guid agencyId, Guid deliveryId) => SignedIds.Create(options.Value.EncryptionKey, OpenPurpose, agencyId, deliveryId);

    public string Click(Guid agencyId, Guid deliveryId, Guid linkId) =>
        SignedIds.Create(options.Value.EncryptionKey, ClickPurpose, agencyId, deliveryId, linkId);

    public bool TryReadOpen(string token, out Guid agencyId, out Guid deliveryId)
    {
        var read = SignedIds.TryRead(options.Value.EncryptionKey, OpenPurpose, token, 2, out var ids);
        (agencyId, deliveryId) = read ? (ids[0], ids[1]) : (Guid.Empty, Guid.Empty);
        return read;
    }

    public bool TryReadClick(string token, out Guid agencyId, out Guid deliveryId, out Guid linkId)
    {
        var read = SignedIds.TryRead(options.Value.EncryptionKey, ClickPurpose, token, 3, out var ids);
        (agencyId, deliveryId, linkId) = read ? (ids[0], ids[1], ids[2]) : (Guid.Empty, Guid.Empty, Guid.Empty);
        return read;
    }
}

public static class TrackingAddress
{
    /// <summary>
    /// Whether recipients can be expected to reach <paramref name="baseUrl"/>: an https address of a public name or address. A
    /// tracked link replaces the real one, so with an address only this machine or network can reach, every link in the email would
    /// be broken for the people who receive it. Then nothing is tracked.
    /// </summary>
    public static bool IsPublic(string baseUrl)
    {
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var address) || address.Scheme != Uri.UriSchemeHttps)
        {
            return false;
        }

        var host = address.IdnHost.TrimEnd('.');
        if (IPAddress.TryParse(host.Trim('[', ']'), out var ip))
        {
            return NetworkAddressRules.IsPublic(ip);
        }

        return host.Contains('.')
            && !host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
            && !host.EndsWith(".localhost", StringComparison.OrdinalIgnoreCase)
            && !host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)
            && !host.EndsWith(".internal", StringComparison.OrdinalIgnoreCase);
    }
}
