using Platform.Email.DTOs;
using Platform.Email.Models;
using Platform.Helpers.Utilities;
using Platform.Helpers.Validation;
using Platform.Infrastructure.Data;

namespace Platform.Email.Services;

/// <summary>
/// What a configuration may hold. The table's CHECK constraints say the same as a second line of defence. Nothing with a control
/// character gets through, so no value can add a line to a message header or a command to a mail server conversation.
/// </summary>
public static class EmailHostingRules
{
    public const int MaxName = 80;
    public const int MaxHost = 253;
    public const int MaxUsername = 320;
    public const int MaxPassword = 256;
    public const int MaxFromName = 100;

    /// <summary>
    /// Checks the request and returns the values to write, or null after adding what is wrong to <paramref name="errors"/>. The
    /// password is checked only for what it may contain; whether one is needed depends on what is stored, so the service decides.
    /// </summary>
    public static EmailHostingValues? Check(SaveEmailHostingRequest request, ValidationErrors errors)
    {
        var name = Text(request.Name, "name", "Give this configuration a name.", MaxName, errors);
        var host = Text(request.Host, "host", "Enter the mail server's address, such as smtp.example.com.", MaxHost, errors)?.ToLowerInvariant();
        if (host is not null && Uri.CheckHostName(host) is not (UriHostNameType.Dns or UriHostNameType.IPv4 or UriHostNameType.IPv6))
        {
            errors.Add("host", "Enter only the server's name or address, such as smtp.example.com, without http:// or a port.");
        }

        if (request.Port is not (>= 1 and <= 65535))
        {
            errors.Add("port", "The port is a number from 1 to 65535.");
        }

        var security = ParseSecurity(request.Security);
        if (security is null)
        {
            errors.Add("security", "Choose STARTTLS or SSL/TLS.");
        }

        var username = Text(request.Username, "username", "Enter the user name for the mail server.", MaxUsername, errors);

        if (!string.IsNullOrEmpty(request.Password))
        {
            if (request.Password.Length > MaxPassword)
            {
                errors.Add("password", $"The password is at most {MaxPassword} characters.");
            }
            else if (request.Password.Any(char.IsControl))
            {
                errors.Add("password", "The password cannot hold line breaks or other control characters.");
            }
        }

        var fromName = Text(request.FromName, "fromName", "Enter the sender name people will see.", MaxFromName, errors);

        if (!EmailAddressHelper.TryNormalize(request.FromEmail, out var fromEmail))
        {
            errors.Add("fromEmail", "Enter a valid sender email address.");
        }

        string? replyTo = null;
        if (!string.IsNullOrWhiteSpace(request.ReplyTo) && !EmailAddressHelper.TryNormalize(request.ReplyTo, out replyTo))
        {
            errors.Add("replyTo", "Enter a valid reply-to email address, or leave it empty.");
        }

        return errors.Any
            ? null
            : new EmailHostingValues(
                name!, host!, request.Port!.Value, security!.Value, username!, fromName!, fromEmail!, replyTo, request.IsDefault);
    }

    private static SmtpSecurity? ParseSecurity(string? value)
    {
        foreach (var candidate in Enum.GetValues<SmtpSecurity>())
        {
            if (value == candidate.ToDb())
            {
                return candidate;
            }
        }

        return null;
    }

    private static string? Text(string? value, string field, string missing, int max, ValidationErrors errors)
    {
        var text = (value ?? string.Empty).Trim();
        if (text.Length == 0)
        {
            errors.Add(field, missing);
            return null;
        }

        if (text.Length > max)
        {
            errors.Add(field, $"This is at most {max} characters.");
            return null;
        }

        if (text.Any(char.IsControl))
        {
            errors.Add(field, "This cannot hold line breaks or other control characters.");
            return null;
        }

        return text;
    }
}
