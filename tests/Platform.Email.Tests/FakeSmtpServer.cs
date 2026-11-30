using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;

namespace Platform.Email.Tests;

/// <summary>
/// A mail server on this machine that speaks just enough SMTP for one sign-in and one message, with a certificate it made for
/// itself. It records what it was told.
/// </summary>
internal sealed class FakeSmtpServer : IAsyncDisposable
{
    public const string Username = "mailer@example.com";
    public const string Password = "s3cret-Mail-Pass";

    private static readonly X509Certificate2 Certificate = MakeCertificate();

    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    private readonly Task _serving;
    private readonly Behaviour _behaviour;

    internal sealed record Behaviour(bool TlsFromTheStart = true, bool OfferStartTls = true, bool RefuseRecipient = false, bool SaySilent = false);

    public FakeSmtpServer(Behaviour? behaviour = null)
    {
        _behaviour = behaviour ?? new Behaviour();
        _listener.Start();
        _serving = ServeAsync(_stop.Token);
    }

    public int Port => ((IPEndPoint)_listener.LocalEndpoint).Port;

    /// <summary>Every command line received, in order.</summary>
    public List<string> Commands { get; } = [];

    public string? Message { get; private set; }

    /// <summary>Whether the sign-in arrived over the encrypted connection.</summary>
    public bool SignedInEncrypted { get; private set; }

    private static X509Certificate2 MakeCertificate()
    {
        using var key = RSA.Create(2048);
        var request = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        using var made = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        // Windows cannot serve TLS with a key that was never stored, so the certificate goes through its file form.
        return X509CertificateLoader.LoadPkcs12(made.Export(X509ContentType.Pfx), null);
    }

    private async Task ServeAsync(CancellationToken cancellationToken)
    {
        try
        {
            using var client = await _listener.AcceptTcpClientAsync(cancellationToken);
            Stream stream = client.GetStream();
            if (_behaviour.SaySilent)
            {
                await Task.Delay(Timeout.Infinite, cancellationToken);
            }

            var encrypted = false;
            if (_behaviour.TlsFromTheStart)
            {
                stream = await SecureAsync(stream, cancellationToken);
                encrypted = true;
            }

            var reader = new StreamReader(stream, Encoding.ASCII);
            await SayAsync(stream, "220 fake.test ready", cancellationToken);

            while (await reader.ReadLineAsync(cancellationToken) is { } line)
            {
                Commands.Add(line);
                var verb = line.Split(' ')[0].ToUpperInvariant();
                switch (verb)
                {
                    case "EHLO":
                        var offer = !encrypted && _behaviour.OfferStartTls ? "250-STARTTLS\r\n" : string.Empty;
                        await SayAsync(stream, $"250-fake.test\r\n{offer}250 AUTH PLAIN", cancellationToken);
                        break;
                    case "STARTTLS":
                        await SayAsync(stream, "220 go ahead", cancellationToken);
                        stream = await SecureAsync(stream, cancellationToken);
                        reader = new StreamReader(stream, Encoding.ASCII);
                        encrypted = true;
                        break;
                    case "AUTH":
                        var expected = Convert.ToBase64String(Encoding.UTF8.GetBytes($"\0{Username}\0{Password}"));
                        SignedInEncrypted = encrypted;
                        // A server that echoes what it was sent, to show that the password does not come back to the caller.
                        await SayAsync(
                            stream,
                            line.EndsWith(expected, StringComparison.Ordinal)
                                ? "235 2.7.0 welcome"
                                : $"535 5.7.8 authentication failed for {line.Split(' ')[^1]}",
                            cancellationToken);
                        break;
                    case "RCPT":
                        await SayAsync(stream, _behaviour.RefuseRecipient ? "550 5.1.1 no such mailbox here" : "250 ok", cancellationToken);
                        break;
                    case "DATA":
                        await SayAsync(stream, "354 go on", cancellationToken);
                        var message = new StringBuilder();
                        while (await reader.ReadLineAsync(cancellationToken) is { } part && part != ".")
                        {
                            message.AppendLine(part);
                        }

                        Message = message.ToString();
                        await SayAsync(stream, "250 2.0.0 queued", cancellationToken);
                        break;
                    case "QUIT":
                        await SayAsync(stream, "221 bye", cancellationToken);
                        return;
                    default:
                        await SayAsync(stream, "250 ok", cancellationToken);
                        break;
                }
            }
        }
        catch (Exception exception) when (exception is OperationCanceledException or IOException or SocketException
            or System.Security.Authentication.AuthenticationException or ObjectDisposedException)
        {
            // The client went away, which several tests are about.
        }
    }

    private static async Task<Stream> SecureAsync(Stream inner, CancellationToken cancellationToken)
    {
        var secure = new SslStream(inner);
        await secure.AuthenticateAsServerAsync(new SslServerAuthenticationOptions { ServerCertificate = Certificate }, cancellationToken);
        return secure;
    }

    private static async Task SayAsync(Stream stream, string text, CancellationToken cancellationToken)
    {
        await stream.WriteAsync(Encoding.ASCII.GetBytes(text + "\r\n"), cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        _listener.Stop();
        await _serving;
        _stop.Dispose();
    }
}
