using System.Net;
using System.Net.Sockets;

namespace Platform.Email.Providers;

/// <summary>
/// Which addresses the API may open a connection to on someone's say-so. Only addresses of the public internet: never this machine,
/// a private or shared network, link-local (which holds cloud metadata services), multicast or reserved ranges.
/// </summary>
public static class NetworkAddressRules
{
    public static bool IsPublic(IPAddress address)
    {
        ArgumentNullException.ThrowIfNull(address);
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        var b = address.GetAddressBytes();
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            return !(b[0] is 0 or 10 or 127 or >= 224
                || (b[0] == 100 && b[1] is >= 64 and <= 127)
                || (b[0] == 169 && b[1] == 254)
                || (b[0] == 172 && b[1] is >= 16 and <= 31)
                || (b[0] == 192 && b[1] == 0 && b[2] is 0 or 2)
                || (b[0] == 192 && b[1] == 168)
                || (b[0] == 198 && b[1] is 18 or 19)
                || (b[0] == 198 && b[1] == 51 && b[2] == 100)
                || (b[0] == 203 && b[1] == 0 && b[2] == 113)
                // A public-looking address that Azure uses for its own services inside a virtual machine.
                || (b[0] == 168 && b[1] == 63 && b[2] == 129 && b[3] == 16));
        }

        // IPv6: only global unicast (2000::/3), and without the ranges that can stand for another address (Teredo, 6to4) or are
        // only for documentation.
        return (b[0] & 0xE0) == 0x20
            && !(b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x00 && b[3] == 0x00)
            && !(b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0D && b[3] == 0xB8)
            && !(b[0] == 0x20 && b[1] == 0x02);
    }
}
