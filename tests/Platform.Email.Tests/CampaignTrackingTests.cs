using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Options;
using NSubstitute;
using Platform.Email.Controllers;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Services;
using Platform.Email.Settings;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Email.Tests;

public sealed class TrackingTests
{
    private static readonly IOptions<EmailOptions> Key = Options.Create(new EmailOptions { EncryptionKey = new string('k', 40) });
    private static readonly TrackingTokens Tokens = new(Key);

    [Theory]
    [InlineData("https://mail.example.com", true)]
    [InlineData("https://example.co.in/mail", true)]
    [InlineData("https://8.8.8.8", true)]
    [InlineData("http://mail.example.com", false)]
    [InlineData("https://localhost:5080", false)]
    [InlineData("https://app.localhost", false)]
    [InlineData("https://my-pc", false)]
    [InlineData("https://server.local", false)]
    [InlineData("https://box.internal", false)]
    [InlineData("https://127.0.0.1", false)]
    [InlineData("https://10.0.0.5", false)]
    [InlineData("https://192.168.1.10", false)]
    [InlineData("https://[::1]", false)]
    [InlineData("", false)]
    public void OnlyAnAddressRecipientsCanReachIsTrackedThrough(string address, bool tracked) =>
        Assert.Equal(tracked, TrackingAddress.IsPublic(address));

    [Fact]
    public void ATrackingTokenCarriesItsIds_AndIsNothingElse()
    {
        var (agency, delivery, link) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        var open = Tokens.Open(agency, delivery);
        var click = Tokens.Click(agency, delivery, link);

        Assert.True(Tokens.TryReadOpen(open, out var a, out var d));
        Assert.Equal((agency, delivery), (a, d));
        Assert.True(Tokens.TryReadClick(click, out a, out d, out var l));
        Assert.Equal((agency, delivery, link), (a, d, l));

        // Neither stands in for the other, nor for the unsubscribe link.
        var unsubscribe = new UnsubscribeTokens(Key);
        Assert.False(Tokens.TryReadOpen(click, out _, out _));
        Assert.False(Tokens.TryReadClick(open, out _, out _, out _));
        Assert.False(unsubscribe.TryRead(open, out _, out _));
        Assert.False(Tokens.TryReadOpen(unsubscribe.Create(agency, delivery), out _, out _));
        Assert.False(Tokens.TryReadClick(click.Remove(10, 1).Insert(10, click[10] == 'A' ? "B" : "A"), out _, out _, out _));
    }

    private static TrackingController Controller(ITrackingRepository repository) =>
        new(repository, Tokens) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };

    [Fact]
    public async Task ThePictureIsAlwaysAnswered_AndOnlyARealTokenIsCounted()
    {
        var repository = Substitute.For<ITrackingRepository>();
        var (agency, delivery) = (Guid.NewGuid(), Guid.NewGuid());

        var bad = await Controller(repository).Open("nonsense", default);
        await repository.DidNotReceiveWithAnyArgs().RecordOpenAsync(default, default, default);
        var good = await Controller(repository).Open(Tokens.Open(agency, delivery), default);

        Assert.Equal(("image/gif", "image/gif"), (bad.ContentType, good.ContentType));
        await repository.Received(1).RecordOpenAsync(agency, delivery, default);
    }

    [Fact]
    public async Task ALinkGoesOnlyToWhatIsStored()
    {
        var repository = Substitute.For<ITrackingRepository>();
        var (agency, delivery, link) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        repository.FollowAsync(agency, delivery, link, default).Returns("https://shop.example.com/café?q=1");

        var followed = await Controller(repository).Click(Tokens.Click(agency, delivery, link), default);
        var gone = await Controller(repository).Click(Tokens.Click(agency, delivery, Guid.NewGuid()), default);
        var forged = await Controller(repository).Click("https://evil.example.com", default);

        // Written as a header can carry it.
        Assert.Equal("https://shop.example.com/caf%C3%A9?q=1", Assert.IsType<RedirectResult>(followed).Url);
        Assert.Equal(404, Assert.IsType<ContentResult>(gone).StatusCode);
        Assert.Equal(404, Assert.IsType<ContentResult>(forged).StatusCode);
    }
}

public sealed class CampaignLogServiceTests
{
    private static readonly Guid Agency = Guid.NewGuid();
    private static readonly Guid User = Guid.NewGuid();
    private readonly ICampaignRepository _campaigns = Substitute.For<ICampaignRepository>();
    private readonly ICampaignLogRepository _log = Substitute.For<ICampaignLogRepository>();
    private readonly EmailOptions _options = new() { PublicBaseUrl = "http://localhost:5080" };
    private readonly Guid _id = Guid.NewGuid();

    public CampaignLogServiceTests()
    {
        _campaigns.OrganizationHasCampaignsAsync(default, default, default).ReturnsForAnyArgs(true);
        _campaigns.FindAsync(default, default, default, default).ReturnsForAnyArgs(new CampaignRow
        {
            Id = _id,
            Name = "News",
            Subject = "Hello",
            Status = "sent",
            SentCount = 2
        });
        _log.ReadAsync(default, default, default, default!, default).ReturnsForAnyArgs(new CampaignLogData(
            new CampaignLogCounts { Recipients = 3, Sent = 2, Failed = 1 },
            [new CampaignLogLinkRow { Url = "https://shop.example.com", Clicks = 4, Recipients = 2 }],
            [new CampaignLogRow { Email = "a@example.com", FullName = "A", Status = "sent", Tracked = true, Opens = 2 }],
            TotalCount: 51));
    }

    private CampaignLogService Service(params string[] permissions)
    {
        var tenant = Substitute.For<ITenantContext>();
        tenant.RequireAgencyId().Returns(Agency);
        tenant.RequireUserId().Returns(User);
        tenant.HasPermission(Arg.Any<string>()).Returns(call => permissions.Contains(call.Arg<string>()));
        return new CampaignLogService(_campaigns, _log, tenant, Options.Create(_options));
    }

    private CampaignLogService Allowed() => Service(PermissionKeys.CampaignsView, PermissionKeys.ContactsView);

    [Theory]
    [InlineData(PermissionKeys.CampaignsView)]
    [InlineData(PermissionKeys.ContactsView)]
    public async Task TheLogNeedsBothPermissions(string only)
    {
        await Assert.ThrowsAsync<ForbiddenException>(() => Service(only).GetAsync(_id, new CampaignLogQuery(), default));
        await _log.DidNotReceiveWithAnyArgs().ReadAsync(default, default, default, default!, default);
    }

    [Fact]
    public async Task ItAnswersTheCampaign_ItsNumbers_AndOnePage()
    {
        var log = await Allowed().GetAsync(_id, new CampaignLogQuery(Page: 2), default);

        Assert.Equal(("News", "sent", 3, 2, 51, 3), (log.Name, log.Status, log.Summary.Recipients, log.Summary.Sent, log.TotalCount, log.TotalPages));
        Assert.Equal("a@example.com", Assert.Single(log.Items).Email);
        Assert.Equal(4, Assert.Single(log.Links).Clicks);
        Assert.False(log.TrackingAvailable);
        _options.PublicBaseUrl = "https://mail.example.com/";
        Assert.True((await Allowed().GetAsync(_id, new CampaignLogQuery(), default)).TrackingAvailable);
    }

    [Fact]
    public async Task AnUnknownCampaignIsNotFound()
    {
        _campaigns.FindAsync(default, default, default, default).ReturnsForAnyArgs((CampaignRow?)null);

        var failure = await Assert.ThrowsAsync<NotFoundException>(() => Allowed().GetAsync(_id, new CampaignLogQuery(), default));

        Assert.Equal("campaign_not_found", failure.Code);
    }

    [Theory]
    [InlineData("status", "opened")]
    [InlineData("activity", "sent")]
    public async Task AFilterThatDoesNotExistIsRefused(string field, string value)
    {
        var query = field == "status" ? new CampaignLogQuery(Status: value) : new CampaignLogQuery(Activity: value);

        var failure = await Assert.ThrowsAsync<BadRequestException>(() => Allowed().GetAsync(_id, query, default));

        Assert.True(failure.Errors!.ContainsKey(field));
    }

    [Fact]
    public void TheRangeAndThePageAreChecked()
    {
        var now = DateTimeOffset.UtcNow;

        Assert.True(new CampaignLogQuery(From: now, To: now).Validate().ToDictionary().ContainsKey("to"));
        Assert.True(new CampaignLogQuery(PageSize: 101).Validate().ToDictionary().ContainsKey("pageSize"));
        Assert.True(new CampaignLogQuery(Search: new string('a', 201)).Validate().ToDictionary().ContainsKey("search"));
    }
}
