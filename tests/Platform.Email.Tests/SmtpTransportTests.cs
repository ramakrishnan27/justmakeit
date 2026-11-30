using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Options;
using Platform.Email.Models;
using Platform.Email.Providers;
using Platform.Email.Services;
using Platform.Email.Settings;

namespace Platform.Email.Tests;

/// <summary>The real MailKit transport against a fake mail server on this machine.</summary>
public sealed class SmtpTransportTests
{
    private static readonly SmtpMessage Message = new(
        "Northwind Foods", "news@example.com", "help@example.com", "someone@example.org", "Test email from JustMakeIt", "It works.\n");

    private static MailKitSmtpTransport Transport(bool allowPrivateHosts = true, bool trustTheFake = true, int timeoutSeconds = 20)
    {
        var options = Options.Create(new EmailOptions { AllowPrivateHosts = allowPrivateHosts, SendTimeoutSeconds = timeoutSeconds });
        return trustTheFake
            ? new MailKitSmtpTransport(options) { CertificateValidation = (_, _, _, _) => true }
            : new MailKitSmtpTransport(options);
    }

    private static SmtpServer Server(int port, SmtpSecurity security = SmtpSecurity.SslTls, string password = FakeSmtpServer.Password, string host = "localhost") =>
        new(host, port, security, FakeSmtpServer.Username, password);

    [Fact]
    public async Task OverSslFromTheStart_TheMessageArrives_AsTheSettingsSay()
    {
        await using var fake = new FakeSmtpServer();

        var outcome = await Transport().SendAsync(Server(fake.Port), Message, default);

        Assert.Equal(new SmtpOutcome(SmtpFailure.None), outcome);
        Assert.True(fake.SignedInEncrypted);
        Assert.Contains(fake.Commands, c => c.StartsWith("MAIL FROM:<news@example.com>", StringComparison.OrdinalIgnoreCase));
        Assert.Contains(fake.Commands, c => c.StartsWith("RCPT TO:<someone@example.org>", StringComparison.OrdinalIgnoreCase));
        Assert.Contains("From: Northwind Foods <news@example.com>", fake.Message);
        Assert.Contains("To: someone@example.org", fake.Message);
        Assert.Contains("Reply-To: help@example.com", fake.Message);
        Assert.Contains("Subject: Test email from JustMakeIt", fake.Message);
        Assert.Contains("It works.", fake.Message);
        // The id is made with the sender's domain, not with the name of this machine.
        Assert.Matches(@"Message-Id: <[^>]+@example\.com>", fake.Message!);
    }

    [Fact]
    public async Task WithStartTls_TheSignInIsEncryptedToo()
    {
        await using var fake = new FakeSmtpServer(new(TlsFromTheStart: false));

        var outcome = await Transport().SendAsync(Server(fake.Port, SmtpSecurity.StartTls), Message, default);

        Assert.True(outcome.Succeeded, outcome.ToString());
        Assert.Contains("STARTTLS", fake.Commands);
        Assert.True(fake.SignedInEncrypted);
    }

    [Fact]
    public async Task AServerThatDoesNotOfferStartTls_IsGivenNeitherThePasswordNorTheMessage()
    {
        await using var fake = new FakeSmtpServer(new(TlsFromTheStart: false, OfferStartTls: false));

        var outcome = await Transport().SendAsync(Server(fake.Port, SmtpSecurity.StartTls), Message, default);

        Assert.Equal(SmtpFailure.TlsNotOffered, outcome.Failure);
        Assert.DoesNotContain(fake.Commands, c => c.StartsWith("AUTH", StringComparison.OrdinalIgnoreCase));
        Assert.Null(fake.Message);
    }

    [Fact]
    public async Task AWrongPassword_SaysSo_AndTheServersEchoOfItIsRemoved()
    {
        await using var fake = new FakeSmtpServer();
        const string wrong = "not-the-Password-42";

        var outcome = await Transport().SendAsync(Server(fake.Port, password: wrong), Message, default);

        Assert.Equal(SmtpFailure.AuthenticationFailed, outcome.Failure);
        Assert.Contains("authentication failed", outcome.ServerReply);
        Assert.DoesNotContain(wrong, outcome.ServerReply);
        Assert.DoesNotContain(
            Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes($"\0{FakeSmtpServer.Username}\0{wrong}")), outcome.ServerReply);
        Assert.Null(fake.Message);
    }

    [Fact]
    public async Task ARefusedRecipient_SaysSo_WithTheServersReply()
    {
        await using var fake = new FakeSmtpServer(new(RefuseRecipient: true));

        var outcome = await Transport().SendAsync(Server(fake.Port), Message, default);

        Assert.Equal(SmtpFailure.RecipientRejected, outcome.Failure);
        Assert.Contains("550", outcome.ServerReply);
        Assert.Contains("no such mailbox here", outcome.ServerReply);
        Assert.Null(fake.Message);
    }

    [Fact]
    public async Task ACertificateNothingTrusts_IsRefused()
    {
        await using var fake = new FakeSmtpServer();

        var outcome = await Transport(trustTheFake: false).SendAsync(Server(fake.Port), Message, default);

        Assert.Equal(SmtpFailure.TlsFailed, outcome.Failure);
        Assert.Empty(fake.Commands);
    }

    [Theory]
    [InlineData("localhost")]
    [InlineData("127.0.0.1")]
    [InlineData("::1")]
    public async Task ThisMachine_IsNotConnectedTo_UnlessAllowed(string host)
    {
        await using var fake = new FakeSmtpServer();

        var outcome = await Transport(allowPrivateHosts: false).SendAsync(Server(fake.Port, host: host), Message, default);

        Assert.Equal(new SmtpOutcome(SmtpFailure.HostNotAllowed), outcome);
        Assert.Empty(fake.Commands);
    }

    [Fact]
    public async Task ANameThatDoesNotExist_IsHostNotFound()
    {
        // .invalid is reserved and never resolves.
        var outcome = await Transport().SendAsync(Server(465, host: "no-such-server.invalid"), Message, default);

        Assert.Equal(SmtpFailure.HostNotFound, outcome.Failure);
    }

    [Fact]
    public async Task NothingListening_IsConnectionFailed()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();

        var outcome = await Transport().SendAsync(Server(port, host: "127.0.0.1"), Message, default);

        Assert.Equal(SmtpFailure.ConnectionFailed, outcome.Failure);
    }

    [Fact]
    public async Task AServerThatSaysNothing_TimesOut()
    {
        await using var fake = new FakeSmtpServer(new(SaySilent: true));

        var outcome = await Transport(timeoutSeconds: 5).SendAsync(Server(fake.Port), Message, default);

        Assert.Equal(SmtpFailure.Timeout, outcome.Failure);
    }

    [Fact]
    public async Task ACallerThatGivesUp_GetsItsCancellation_NotAResult()
    {
        await using var fake = new FakeSmtpServer(new(SaySilent: true));
        using var caller = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Transport().SendAsync(Server(fake.Port), Message, caller.Token));
    }

    [Fact]
    public void AReply_IsOneShortLine()
    {
        var server = Server(465);

        Assert.Equal("a b c", MailKitSmtpTransport.Clean("a\r\nb\t  c", server));
        Assert.Equal("x *** y", MailKitSmtpTransport.Clean($"x {FakeSmtpServer.Password} y", server));
        Assert.Equal(301, MailKitSmtpTransport.Clean(new string('z', 1000), server)!.Length);
        Assert.Null(MailKitSmtpTransport.Clean(" \r\n ", server));
    }
}

public sealed class NetworkAddressRulesTests
{
    [Theory]
    [InlineData("8.8.8.8")]
    [InlineData("172.15.0.1")]
    [InlineData("172.32.0.1")]
    [InlineData("100.63.255.255")]
    [InlineData("192.169.0.1")]
    [InlineData("2606:4700:4700::1111")]
    [InlineData("::ffff:8.8.8.8")]
    public void ThePublicInternet_IsAllowed(string address) => Assert.True(NetworkAddressRules.IsPublic(IPAddress.Parse(address)));

    [Theory]
    [InlineData("0.0.0.0")]
    [InlineData("10.1.2.3")]
    [InlineData("100.64.0.1")]
    [InlineData("127.0.0.1")]
    [InlineData("127.255.255.254")]
    [InlineData("169.254.169.254")] // the cloud metadata service
    [InlineData("168.63.129.16")]
    [InlineData("172.16.0.1")]
    [InlineData("172.31.255.255")]
    [InlineData("192.0.0.1")]
    [InlineData("192.168.1.1")]
    [InlineData("198.18.0.1")]
    [InlineData("224.0.0.1")]
    [InlineData("255.255.255.255")]
    [InlineData("::")]
    [InlineData("::1")]
    [InlineData("fe80::1")]
    [InlineData("fec0::1")]
    [InlineData("fc00::1")]
    [InlineData("fd12:3456::1")]
    [InlineData("ff02::1")]
    [InlineData("::ffff:127.0.0.1")]
    [InlineData("::ffff:10.0.0.1")]
    [InlineData("64:ff9b::a00:1")]
    [InlineData("2001:0:4136:e378::1")]
    [InlineData("2002:a00:1::1")]
    [InlineData("2001:db8::1")]
    public void EverythingElse_IsNot(string address) => Assert.False(NetworkAddressRules.IsPublic(IPAddress.Parse(address)));
}

public sealed class TestEmailThrottleTests
{
    [Fact]
    public void EachOrganization_HasItsOwnShare()
    {
        using var throttle = new TestEmailThrottle(Options.Create(new EmailOptions { TestsPerMinute = 2 }));
        var one = Guid.NewGuid();

        Assert.True(throttle.TryTake(one));
        Assert.True(throttle.TryTake(one));
        Assert.False(throttle.TryTake(one));
        Assert.True(throttle.TryTake(Guid.NewGuid()));
    }
}
