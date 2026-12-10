using System.Text.RegularExpressions;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NSubstitute;
using Platform.Email.Controllers;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Providers;
using Platform.Email.Services;
using Platform.Email.Settings;

namespace Platform.Email.Tests;

/// <summary>What the sender does with a campaign that is due, with the database and the mail server stood in for.</summary>
public sealed class CampaignSenderTests
{
    private static readonly Guid Agency = Guid.NewGuid();
    private static readonly Guid Campaign = Guid.NewGuid();
    private static readonly Guid Workspace = Guid.NewGuid();

    private readonly ICampaignSendRepository _repository = Substitute.For<ICampaignSendRepository>();
    private readonly IEmailImageRepository _images = NoImages();

    private readonly ISmtpTransport _transport = Substitute.For<ISmtpTransport>();
    private readonly ISmtpPasswordProtector _protector = Substitute.For<ISmtpPasswordProtector>();
    private readonly EmailOptions _options = new() { PublicBaseUrl = "https://mail.example.com/", EncryptionKey = new string('k', 40) };
    private readonly Queue<Delivery> _deliveries = new();
    private readonly List<SmtpMessage> _sent = [];
    private readonly ClaimedCampaign _claimed = new() { AgencyId = Agency, CampaignId = Campaign, EmailEnabled = true };
    private readonly SendJob _job = new()
    {
        CampaignId = Campaign,
        WorkspaceId = Workspace,
        Subject = "Hello",
        PreviewText = "Preview",
        BodyDoc = """{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"<b>News</b>"}]}]}""",
        BodyText = "<b>News</b>"
    };

    private SmtpOutcome _outcome = new(SmtpFailure.None);

    public CampaignSenderTests()
    {
        _protector.IsConfigured.Returns(true);
        _protector.Unprotect(default!, default, default).ReturnsForAnyArgs("secret");
        _repository.ClaimAsync(default, default, default).ReturnsForAnyArgs([_claimed]);
        _repository.LoadAsync(default, default, default).ReturnsForAnyArgs(_job);
        _repository.FindServerAsync(default, default, default).ReturnsForAnyArgs(new SendingServer
        {
            Id = Guid.NewGuid(),
            SmtpHost = "smtp.example.com",
            SmtpPort = 465,
            Security = "ssltls",
            Username = "news@example.com",
            PasswordEncrypted = [1],
            FromName = "Example Homes",
            FromEmail = "news@example.com"
        });
        _repository.ClaimDeliveryAsync(default, default, default)
            .ReturnsForAnyArgs(_ => _deliveries.Count > 0 ? _deliveries.Dequeue() : null);
        _transport.SendAsync(default!, default!, default).ReturnsForAnyArgs(call =>
        {
            _sent.Add(call.Arg<SmtpMessage>());
            return _outcome;
        });
    }

    private static IEmailImageRepository NoImages()
    {
        var images = Substitute.For<IEmailImageRepository>();
        images.LoadAsync(default, default, default!, default).ReturnsForAnyArgs([]);
        return images;
    }

    private IUnsubscribeTokens Tokens => new UnsubscribeTokens(Options.Create(_options));

    private ITrackingTokens Tracking => new TrackingTokens(Options.Create(_options));

    private Task<int> Run() => new CampaignSender(
        _repository, _images, _transport, _protector, Tokens, Tracking, Options.Create(_options), NullLogger<CampaignSender>.Instance)
        .ProcessDueAsync(default);

    private Delivery Recipient(string email, int attempts = 0)
    {
        var delivery = new Delivery { Id = Guid.NewGuid(), Email = email, FullName = "A Person", Attempts = attempts };
        _deliveries.Enqueue(delivery);
        return delivery;
    }

    private Task Stopped(string problem) => _repository.Received(1).FailAsync(Agency, Campaign, problem, Arg.Any<string?>(), Arg.Any<CancellationToken>());

    [Fact]
    public async Task EveryRecipientGetsTheirOwnEmail_WithTheirOwnUnsubscribeLink()
    {
        var first = Recipient("a@example.com");
        var second = Recipient("b@example.com");

        Assert.Equal(2, await Run());

        Assert.Equal(["a@example.com", "b@example.com"], _sent.Select(m => m.To));
        var message = _sent[0];
        Assert.Equal(("Example Homes", "news@example.com", "A Person", "Hello"), (message.FromName, message.FromEmail, message.ToName, message.Subject));
        var link = $"https://mail.example.com/u/{Tokens.Create(Agency, first.Id)}";
        Assert.Equal(link, message.UnsubscribeUrl);
        Assert.Contains($"Unsubscribe: {link}", message.Body);
        Assert.Contains($"href=\"{link}\"", message.HtmlBody);
        // What was typed stays text.
        Assert.Contains("&lt;b&gt;News&lt;/b&gt;", message.HtmlBody);
        Assert.NotEqual(link, _sent[1].UnsubscribeUrl);
        await _repository.Received(1).PrepareAsync(Agency, Campaign, Arg.Any<CancellationToken>());
        await _repository.Received(1).MarkSentAsync(Agency, Campaign, first.Id, Arg.Any<CancellationToken>());
        await _repository.Received(1).MarkSentAsync(Agency, Campaign, second.Id, Arg.Any<CancellationToken>());
        await _repository.Received(1).CompleteAsync(Agency, Campaign, Arg.Any<CancellationToken>());
    }

    private const string Linked =
        """{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Visit","marks":[{"type":"link","attrs":{"href":"https://shop.example.com/a?x=1&y=2"}}]},{"type":"text","text":"Write","marks":[{"type":"link","attrs":{"href":"mailto:help@example.com"}}]},{"type":"text","text":" https://shop.example.com/a?x=1&y=2"}]}]}""";

    [Fact]
    public async Task WithAPublicAddress_LinksAndOpensAreTracked()
    {
        _job.BodyDoc = Linked;
        var link = Guid.NewGuid();
        _repository.EnsureLinksAsync(default, default, default, default!, default).ReturnsForAnyArgs(
            new Dictionary<string, Guid> { ["https://shop.example.com/a?x=1&y=2"] = link });
        var delivery = Recipient("a@example.com");

        await Run();

        var html = Assert.Single(_sent).HtmlBody!;
        Assert.Contains($"href=\"https://mail.example.com/t/c/{Tracking.Click(Agency, delivery.Id, link)}\"", html);
        Assert.Contains($"src=\"https://mail.example.com/t/o/{Tracking.Open(Agency, delivery.Id)}\"", html);
        // A mail address, the unsubscribe link and an address merely written as text stay as they are.
        Assert.Contains("href=\"mailto:help@example.com\"", html);
        Assert.Contains($"href=\"https://mail.example.com/u/{Tokens.Create(Agency, delivery.Id)}\"", html);
        Assert.Contains(" https://shop.example.com/a?x=1&amp;y=2", html);
        Assert.DoesNotContain("href=\"https://shop.example.com", html);
        await _repository.Received(1).EnsureLinksAsync(
            Agency, Campaign, Workspace,
            Arg.Is<IReadOnlyList<string>>(urls => urls.SequenceEqual(new[] { "https://shop.example.com/a?x=1&y=2" })),
            Arg.Any<CancellationToken>());
        await _repository.Received(1).MarkTrackedAsync(Agency, delivery.Id, Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData("http://localhost:5080")]
    [InlineData("http://mail.example.com")]
    [InlineData("https://localhost")]
    [InlineData("https://192.168.1.10")]
    public async Task WithAnAddressRecipientsCannotReach_NothingIsTracked_AndLinksAreAsWritten(string address)
    {
        _options.PublicBaseUrl = address;
        _job.BodyDoc = Linked;
        Recipient("a@example.com");

        await Run();

        var html = Assert.Single(_sent).HtmlBody!;
        Assert.Contains("href=\"https://shop.example.com/a?x=1&amp;y=2\"", html);
        Assert.DoesNotContain("/t/c/", html);
        Assert.DoesNotContain("<img", html);
        await _repository.DidNotReceiveWithAnyArgs().EnsureLinksAsync(default, default, default, default!, default);
        await _repository.DidNotReceiveWithAnyArgs().MarkTrackedAsync(default, default, default);
    }

    [Fact]
    public async Task OneCallSendsOnlyItsShareOfAMinute()
    {
        for (var i = 0; i < 20; i++)
        {
            Recipient($"p{i}@example.com");
        }

        // 30 a minute, looked at every 15 seconds.
        Assert.Equal(7, await Run());
    }

    [Fact]
    public async Task APreparedCampaignIsNotPreparedAgain()
    {
        _job.Prepared = true;

        await Run();

        await _repository.DidNotReceiveWithAnyArgs().PrepareAsync(default, default, default);
    }

    [Theory]
    [InlineData("workspace_deleted")]
    [InlineData("platform_not_enabled")]
    [InlineData("sending_not_configured")]
    [InlineData("no_email_hosting")]
    [InlineData("password_unreadable")]
    public async Task ACampaignThatCannotBeSentSaysWhy_AndNothingGoesOut(string problem)
    {
        Recipient("a@example.com");
        switch (problem)
        {
            case "workspace_deleted":
                _job.WorkspaceDeleted = true;
                break;
            case "platform_not_enabled":
                _claimed.EmailEnabled = false;
                break;
            case "sending_not_configured":
                _options.PublicBaseUrl = "";
                break;
            case "no_email_hosting":
                _repository.FindServerAsync(default, default, default).ReturnsForAnyArgs((SendingServer?)null);
                break;
            default:
                _protector.Unprotect(default!, default, default)
                    .ReturnsForAnyArgs(_ => throw new System.Security.Cryptography.CryptographicException());
                break;
        }

        Assert.Equal(0, await Run());

        Assert.Empty(_sent);
        await Stopped(problem);
    }

    [Theory]
    [InlineData(SmtpFailure.AuthenticationFailed, "authentication_failed")]
    [InlineData(SmtpFailure.SenderRejected, "sender_rejected")]
    [InlineData(SmtpFailure.TlsFailed, "tls_failed")]
    [InlineData(SmtpFailure.TlsNotOffered, "tls_not_offered")]
    [InlineData(SmtpFailure.HostNotAllowed, "host_not_allowed")]
    public async Task AProblemWithTheSettingsStopsAtTheFirstRecipient(SmtpFailure failure, string problem)
    {
        _outcome = new SmtpOutcome(failure, "535 no");
        var first = Recipient("a@example.com");
        Recipient("b@example.com");

        await Run();

        Assert.Single(_sent);
        await _repository.Received(1).ReleaseDeliveryAsync(Agency, first.Id, Arg.Any<CancellationToken>());
        await _repository.DidNotReceiveWithAnyArgs().MarkFailedAsync(default, default, default, default);
        await Stopped(problem);
    }

    [Fact]
    public async Task ARecipientRefusedForGoodIsFailed_AndTheRestGoOn()
    {
        _outcome = new SmtpOutcome(SmtpFailure.RecipientRejected, "550 no such user");
        var first = Recipient("a@example.com");
        Recipient("b@example.com");

        await Run();

        Assert.Equal(2, _sent.Count);
        await _repository.Received(1).MarkFailedAsync(Agency, first.Id, "550 no such user", Arg.Any<CancellationToken>());
        await _repository.DidNotReceiveWithAnyArgs().FailAsync(default, default, default!, default, default);
        await _repository.Received(1).CompleteAsync(Agency, Campaign, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ARecipientToldToWaitIsTriedAgain_ButNotForEver()
    {
        _outcome = new SmtpOutcome(SmtpFailure.Rejected, "451 try later");
        var fresh = Recipient("a@example.com");
        var tired = Recipient("b@example.com", attempts: 2);

        await Run();

        await _repository.Received(1).RetryDeliveryAsync(Agency, fresh.Id, Arg.Any<TimeSpan>(), "451 try later", Arg.Any<CancellationToken>());
        await _repository.Received(1).MarkFailedAsync(Agency, tired.Id, "451 try later", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task AServerThatCannotBeReachedHoldsTheCampaign_ThenStopsIt()
    {
        _outcome = new SmtpOutcome(SmtpFailure.ConnectionFailed);
        var first = Recipient("a@example.com");
        Recipient("b@example.com");
        _repository.HoldAsync(default, default, default, default).ReturnsForAnyArgs(1);

        await Run();

        Assert.Single(_sent);
        await _repository.Received(1).ReleaseDeliveryAsync(Agency, first.Id, Arg.Any<CancellationToken>());
        await _repository.DidNotReceiveWithAnyArgs().FailAsync(default, default, default!, default, default);
        await _repository.DidNotReceiveWithAnyArgs().CompleteAsync(default, default, default);

        _repository.HoldAsync(default, default, default, default).ReturnsForAnyArgs(3);
        await Run();

        await Stopped("connection_failed");
    }

    [Fact]
    public async Task ARecipientThatKeepsTimingOutIsGivenUp()
    {
        _outcome = new SmtpOutcome(SmtpFailure.Timeout);
        var tired = Recipient("a@example.com", attempts: 2);
        _repository.HoldAsync(default, default, default, default).ReturnsForAnyArgs(1);

        await Run();

        await _repository.Received(1).MarkFailedAsync(Agency, tired.Id, "timeout", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task OneCampaignThatBreaksDoesNotStopTheOthers()
    {
        var other = new ClaimedCampaign { AgencyId = Guid.NewGuid(), CampaignId = Guid.NewGuid(), EmailEnabled = true };
        _repository.ClaimAsync(default, default, default).ReturnsForAnyArgs([other, _claimed]);
        _repository.LoadAsync(other.AgencyId, other.CampaignId, Arg.Any<CancellationToken>())
            .Returns<SendJob?>(_ => throw new InvalidOperationException("broken"));
        Recipient("a@example.com");

        Assert.Equal(1, await Run());
    }

    [Fact]
    public async Task ACampaignSomebodyStoppedIsLeftAlone()
    {
        _repository.LoadAsync(default, default, default).ReturnsForAnyArgs((SendJob?)null);

        Assert.Equal(0, await Run());
        Assert.Empty(_sent);
    }
}

public sealed class UnsubscribeTests
{
    private static UnsubscribeTokens Tokens(string key = "0123456789012345678901234567890123456789") =>
        new(Options.Create(new EmailOptions { EncryptionKey = key }));

    [Fact]
    public void ALinkNamesItsOrganizationAndDelivery_AndFitsInAnAddress()
    {
        var (agency, delivery) = (Guid.NewGuid(), Guid.NewGuid());

        var token = Tokens().Create(agency, delivery);

        Assert.Matches("^[A-Za-z0-9_-]{64}$", token);
        Assert.True(Tokens().TryRead(token, out var readAgency, out var readDelivery));
        Assert.Equal((agency, delivery), (readAgency, readDelivery));
    }

    [Fact]
    public void AChangedOrForgedLinkIsRefused()
    {
        var token = Tokens().Create(Guid.NewGuid(), Guid.NewGuid());

        for (var i = 0; i < token.Length; i += 7)
        {
            var changed = token.Remove(i, 1).Insert(i, token[i] == 'A' ? "B" : "A");
            Assert.False(Tokens().TryRead(changed, out _, out _), $"position {i}");
        }

        Assert.False(Tokens("another-key-another-key-another-key-123").TryRead(token, out _, out _));
        Assert.False(Tokens("").TryRead(token, out _, out _));
        Assert.False(Tokens().TryRead("", out _, out _));
        Assert.False(Tokens().TryRead(token[..63], out _, out _));
        Assert.False(Tokens().TryRead(new string('!', 64), out _, out _));
    }

    [Fact]
    public void OnlyEnoughOfTheAddressIsShownToRecogniseIt() =>
        Assert.Equal("j***@example.com", UnsubscribeController.Mask("jane@example.com"));

    [Theory]
    [InlineData("https://mail.example.com/u/x", true)]
    [InlineData("http://localhost:5080/u/x", false)]
    public void TheEmailCarriesBothBodies_AndTheUnsubscribeHeaders(string link, bool oneClick)
    {
        using var mime = MailKitSmtpTransport.Compose(
            new SmtpMessage("Homes", "news@example.com", null, "a@example.com", "Hello", "Plain")
            {
                ToName = "A Person",
                HtmlBody = "<p>Html</p>",
                UnsubscribeUrl = link
            });

        Assert.Equal("Plain", mime.TextBody);
        Assert.Equal("<p>Html</p>", mime.HtmlBody);
        Assert.Equal($"<{link}>", mime.Headers["List-Unsubscribe"]);
        Assert.Equal(oneClick ? "List-Unsubscribe=One-Click" : null, mime.Headers["List-Unsubscribe-Post"]);
        Assert.Contains("A Person", mime.To.ToString());
    }

    [Fact]
    public void ThePreviewHasNoUnsubscribeLine()
    {
        using var document = System.Text.Json.JsonDocument.Parse("""{"type":"doc","content":[]}""");

        Assert.DoesNotContain("Unsubscribe", EmailRenderer.ToHtml("s", "", document.RootElement));
    }

    [Theory]
    [InlineData("", true)]
    [InlineData("https://mail.example.com", true)]
    [InlineData("http://localhost:5080", true)]
    [InlineData("mail.example.com", false)]
    [InlineData("ftp://example.com", false)]
    [InlineData("https://example.com/?a=1", false)]
    [InlineData("https://user:pass@example.com", false)]
    public void ThePublicAddressIsAPlainWebAddress(string address, bool allowed) =>
        Assert.Equal(allowed, new EmailOptionsValidator().Validate(null, new EmailOptions { PublicBaseUrl = address }).Succeeded);

    [Fact]
    public void EveryReasonACampaignStopsFitsTheColumn()
    {
        var codes = typeof(SendProblems).GetFields().Select(field => (string)field.GetValue(null)!).ToList();

        Assert.All(codes, code => Assert.True(Regex.IsMatch(code, "^[a-z_]{1,60}$"), code));
        Assert.Equal(codes.Count, codes.Distinct().Count());
    }
}
