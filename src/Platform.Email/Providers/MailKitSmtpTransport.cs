using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Options;
using MimeKit;
using MimeKit.Utils;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Settings;
using Platform.Helpers.Utilities;

namespace Platform.Email.Providers;

/// <summary>
/// SMTP through MailKit. The server's name is looked up here and the connection is made to the checked address itself, so a name
/// cannot answer with a public address for the check and a private one for the connection. The connection is always encrypted
/// (STARTTLS is required, never merely used if offered) and the certificate is checked against the name.
/// </summary>
public sealed class MailKitSmtpTransport(IOptions<EmailOptions> options) : ISmtpTransport
{
    private const int MaxReplyLength = 300;

    /// <summary>For tests only, whose fake server has a certificate nothing trusts. Null: the normal checks.</summary>
    internal RemoteCertificateValidationCallback? CertificateValidation { get; init; }

    private enum Stage
    {
        Connecting,
        SecuringAndGreeting,
        SigningIn,
        Sending
    }

    public async Task<SmtpOutcome> SendAsync(SmtpServer server, SmtpMessage message, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(TimeSpan.FromSeconds(settings.SendTimeoutSeconds));
        var token = limit.Token;
        var stage = Stage.Connecting;

        try
        {
            IPAddress[] addresses;
            try
            {
                addresses = await Dns.GetHostAddressesAsync(server.Host, token);
            }
            catch (Exception exception) when (exception is SocketException or ArgumentException)
            {
                return new SmtpOutcome(SmtpFailure.HostNotFound);
            }

            if (addresses.Length == 0)
            {
                return new SmtpOutcome(SmtpFailure.HostNotFound);
            }

            var allowed = settings.AllowPrivateHosts ? addresses : addresses.Where(NetworkAddressRules.IsPublic).ToArray();
            if (allowed.Length == 0)
            {
                return new SmtpOutcome(SmtpFailure.HostNotAllowed);
            }

            using var socket = await ConnectAsync(allowed, server.Port, token);
            if (socket is null)
            {
                return new SmtpOutcome(SmtpFailure.ConnectionFailed);
            }

            using var client = new SmtpClient();
            client.Timeout = settings.SendTimeoutSeconds * 1000;
            if (CertificateValidation is not null)
            {
                client.ServerCertificateValidationCallback = CertificateValidation;
                client.CheckCertificateRevocation = false;
            }

            stage = Stage.SecuringAndGreeting;
            var encryption = server.Security == SmtpSecurity.SslTls ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls;
            await client.ConnectAsync(socket, server.Host, server.Port, encryption, token);

            stage = Stage.SigningIn;
            await client.AuthenticateAsync(server.Username, server.Password, token);

            stage = Stage.Sending;
            using var mime = Compose(message);
            await client.SendAsync(mime, token);

            // The server has the message. A goodbye that goes wrong changes nothing.
            try
            {
                await client.DisconnectAsync(true, token);
            }
            catch (Exception exception) when (exception is IOException or ProtocolException or CommandException or OperationCanceledException)
            {
            }

            return new SmtpOutcome(SmtpFailure.None);
        }
        // A caller that gave up gets its cancellation, and once the time is up it is the time being up, whatever the library throws on
        // the way out (a cancelled TLS handshake, for one, comes out as a handshake failure).
        catch (Exception exception) when (cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException("The send was cancelled.", exception, cancellationToken);
        }
        catch (Exception) when (limit.IsCancellationRequested)
        {
            return new SmtpOutcome(SmtpFailure.Timeout);
        }
        catch (SslHandshakeException)
        {
            return new SmtpOutcome(SmtpFailure.TlsFailed);
        }
        catch (NotSupportedException exception)
        {
            return Failed(stage == Stage.SigningIn ? SmtpFailure.AuthenticationFailed : SmtpFailure.TlsNotOffered, exception.Message, server);
        }
        catch (MailKit.Security.AuthenticationException exception)
        {
            return Failed(SmtpFailure.AuthenticationFailed, exception.Message, server);
        }
        catch (SmtpCommandException exception)
        {
            var failure = exception.ErrorCode switch
            {
                SmtpErrorCode.SenderNotAccepted => SmtpFailure.SenderRejected,
                SmtpErrorCode.RecipientNotAccepted => SmtpFailure.RecipientRejected,
                _ => stage == Stage.SigningIn ? SmtpFailure.AuthenticationFailed : SmtpFailure.Rejected
            };
            return Failed(failure, $"{(int)exception.StatusCode} {exception.Message}", server);
        }
        catch (Exception exception) when (exception is IOException or SocketException or ProtocolException)
        {
            return Failed(stage == Stage.Sending ? SmtpFailure.Rejected : SmtpFailure.ConnectionFailed, exception.Message, server);
        }
    }

    private static async Task<Socket?> ConnectAsync(IPAddress[] addresses, int port, CancellationToken cancellationToken)
    {
        // IPv4 first: a network without working IPv6 would otherwise spend the time on it.
        foreach (var address in addresses.OrderBy(a => a.AddressFamily == AddressFamily.InterNetwork ? 0 : 1))
        {
            var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
            try
            {
                await socket.ConnectAsync(new IPEndPoint(address, port), cancellationToken);
                return socket;
            }
            catch (SocketException)
            {
                socket.Dispose();
            }
            catch
            {
                socket.Dispose();
                throw;
            }
        }

        return null;
    }

    internal static MimeMessage Compose(SmtpMessage message)
    {
        var mime = new MimeMessage();
        mime.From.Add(new MailboxAddress(message.FromName, message.FromEmail));
        mime.To.Add(new MailboxAddress(message.ToName, message.To));
        if (message.ReplyTo is not null)
        {
            mime.ReplyTo.Add(new MailboxAddress(string.Empty, message.ReplyTo));
        }

        mime.Subject = message.Subject;
        // The sender's domain, not the name of the machine the API happens to run on, which the default would give away.
        mime.MessageId = MimeUtils.GenerateMessageId(EmailAddressHelper.GetDomain(message.FromEmail));
        var plain = new TextPart("plain") { Text = message.Body };
        if (message.HtmlBody is null)
        {
            mime.Body = plain;
        }
        else if (message.InlineImages.Count == 0)
        {
            mime.Body = new MultipartAlternative { plain, new TextPart("html") { Text = message.HtmlBody } };
        }
        else
        {
            // The HTML and its pictures go together as one related part, so a mail app shows the pictures in place.
            var related = new MultipartRelated { Root = new TextPart("html") { Text = message.HtmlBody } };
            foreach (var image in message.InlineImages)
            {
                var part = new MimePart(ContentType.Parse(image.ContentType))
                {
                    Content = new MimeContent(new MemoryStream(image.Data)),
                    ContentTransferEncoding = ContentEncoding.Base64,
                    ContentId = image.ContentId,
                    ContentDisposition = new ContentDisposition(ContentDisposition.Inline)
                };
                related.Add(part);
            }

            mime.Body = new MultipartAlternative { plain, related };
        }
        if (message.UnsubscribeUrl is { } unsubscribe)
        {
            mime.Headers.Add(HeaderId.ListUnsubscribe, $"<{unsubscribe}>");
            // One-click (RFC 8058) is only defined for https.
            if (unsubscribe.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                mime.Headers.Add(HeaderId.ListUnsubscribePost, "List-Unsubscribe=One-Click");
            }
        }

        return mime;
    }

    private static SmtpOutcome Failed(SmtpFailure failure, string reply, SmtpServer server) => new(failure, Clean(reply, server));

    /// <summary>One short line, without the password in any form a server might echo back.</summary>
    internal static string? Clean(string reply, SmtpServer server)
    {
        var text = new string([.. reply.Select(c => char.IsControl(c) ? ' ' : c)]);
        string[] secrets =
        [
            server.Password,
            Convert.ToBase64String(Encoding.UTF8.GetBytes(server.Password)),
            Convert.ToBase64String(Encoding.UTF8.GetBytes($"\0{server.Username}\0{server.Password}"))
        ];
        foreach (var secret in secrets)
        {
            text = text.Replace(secret, "***", StringComparison.Ordinal);
        }

        text = string.Join(' ', text.Split(' ', StringSplitOptions.RemoveEmptyEntries));
        if (text.Length > MaxReplyLength)
        {
            text = text[..MaxReplyLength] + "…";
        }

        return text.Length == 0 ? null : text;
    }
}
