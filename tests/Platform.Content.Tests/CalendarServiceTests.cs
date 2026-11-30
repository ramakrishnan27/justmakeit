using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Platform.Content.DTOs;
using Platform.Content.Entities;
using Platform.Content.Features.Calendar;
using Platform.Content.Interfaces;
using Platform.Content.Tests.Support;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;

namespace Platform.Content.Tests;

public sealed class CalendarServiceTests : ServiceTestBase
{
    private readonly ICalendarRepository _calendar = Substitute.For<ICalendarRepository>();
    private readonly CalendarService _service;
    private static readonly CancellationToken Ct = CancellationToken.None;
    private static readonly DateTimeOffset From = new(2026, 10, 26, 0, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset To = new(2026, 12, 7, 0, 0, 0, TimeSpan.Zero);

    public CalendarServiceTests()
    {
        _service = new CalendarService(_calendar, Posts, Tenant, Time, NullLogger<CalendarService>.Instance);
        _calendar.ListAsync(default, default, default, default, default, default, default).ReturnsForAnyArgs(new CalendarRows([], []));
        _calendar.SetPlannedDateAsync(default, default, default, default, default).ReturnsForAnyArgs(true);
    }

    private void SignInForTheCalendar() => SignIn(PermissionKeys.CalendarView, PermissionKeys.ContentStudioView, PermissionKeys.ContentStudioCreate);

    private static CalendarRow Row(string status = "scheduled") =>
        new() { Id = Guid.NewGuid(), WorkspaceId = TestData.WorkspaceId, ContentType = "social_post", Title = "Launch", Status = status, At = TestData.Now };

    private ContentPostAggregate Have(string status)
    {
        var post = TestData.StoredPost(TestData.NewPost(platforms: ["instagram"]), status, status == "scheduled" ? TestData.Now.AddDays(1) : null);
        Stored(post);
        return post;
    }

    // --- Reading ----------------------------------------------------------------------------------

    [Theory]
    [InlineData(PermissionKeys.CalendarView)]
    [InlineData(PermissionKeys.ContentStudioView)]
    public async Task Reading_NeedsBothTheCalendarAndContent_OneAloneIsRefused(string only)
    {
        SignIn(only);

        var failure = await Assert.ThrowsAsync<ForbiddenException>(() => _service.ListAsync(new CalendarQuery(From, To), Ct));

        Assert.Equal("insufficient_permission", failure.Code);
        Assert.Empty(_calendar.ReceivedCalls());
    }

    [Fact]
    public async Task Reading_PassesTheOrganizationTheRangeAndTheWorkspace_AndOneRowMoreThanItSends()
    {
        SignInForTheCalendar();
        var workspace = Guid.NewGuid();

        await _service.ListAsync(new CalendarQuery(From.ToOffset(TimeSpan.FromHours(5.5)), To, workspace), Ct);

        await _calendar.Received(1).ListAsync(
            TestData.AgencyId, TestData.UserId, workspace, Arg.Is<DateTimeOffset>(f => f == From && f.Offset == TimeSpan.Zero), To,
            CalendarService.MaxItems + 1, Ct);
    }

    [Fact]
    public async Task Reading_GivesEachPostItsOwnPlatforms()
    {
        SignInForTheCalendar();
        var first = Row();
        var second = Row("draft");
        _calendar.ListAsync(default, default, default, default, default, default, default).ReturnsForAnyArgs(new CalendarRows(
            [first, second],
            [
                new PostPlatformSummary { PostId = first.Id, Platform = "instagram", PublishStatus = "scheduled" },
                new PostPlatformSummary { PostId = first.Id, Platform = "x", PublishStatus = "scheduled" }
            ]));

        var response = await _service.ListAsync(new CalendarQuery(From, To), Ct);

        Assert.False(response.Truncated);
        Assert.Equal(["instagram", "x"], response.Items[0].Platforms.Select(p => p.Platform));
        Assert.Empty(response.Items[1].Platforms);
        Assert.Equal("draft", response.Items[1].Status);
    }

    [Fact]
    public async Task Reading_SaysWhenThereWasMoreThanItSends()
    {
        SignInForTheCalendar();
        var rows = Enumerable.Range(0, CalendarService.MaxItems + 1).Select(_ => Row()).ToList();
        _calendar.ListAsync(default, default, default, default, default, default, default).ReturnsForAnyArgs(new CalendarRows(rows, []));

        var response = await _service.ListAsync(new CalendarQuery(From, To), Ct);

        Assert.True(response.Truncated);
        Assert.Equal(CalendarService.MaxItems, response.Items.Count);
    }

    [Theory]
    [InlineData(null, 10, "from")]
    [InlineData(0, null, "to")]
    [InlineData(5, 5, "to")]
    [InlineData(6, 5, "to")]
    [InlineData(0, CalendarQuery.MaxDays + 1, "to")]
    public async Task Reading_RefusesARangeThatIsMissingBackwardsOrTooLong(int? from, int? to, string field)
    {
        SignInForTheCalendar();
        var query = new CalendarQuery(from is { } f ? From.AddDays(f) : null, to is { } t ? From.AddDays(t) : null);

        var failure = await Assert.ThrowsAsync<BadRequestException>(() => _service.ListAsync(query, Ct));

        Assert.Contains(field, failure.Errors!.Keys);
        Assert.Empty(_calendar.ReceivedCalls());
    }

    // --- Moving a draft ---------------------------------------------------------------------------

    [Fact]
    public async Task Moving_NeedsTheCreatePermission()
    {
        SignIn(PermissionKeys.CalendarView, PermissionKeys.ContentStudioView);

        await Assert.ThrowsAsync<ForbiddenException>(
            () => _service.SetPlannedDateAsync(Guid.NewGuid(), new PlannedDateRequest(TestData.Now.AddDays(1)), Ct));

        Assert.Empty(Posts.ReceivedCalls());
        Assert.Empty(_calendar.ReceivedCalls());
    }

    [Fact]
    public async Task Moving_ADraft_SavesTheNewDate()
    {
        SignInForTheCalendar();
        var post = Have("draft");
        var when = TestData.Now.AddDays(3);

        await _service.SetPlannedDateAsync(post.Post.Id, new PlannedDateRequest(when), Ct);

        await _calendar.Received(1).SetPlannedDateAsync(TestData.AgencyId, TestData.UserId, post.Post.Id, when, Ct);
    }

    [Theory]
    [InlineData("scheduled")]
    [InlineData("publishing")]
    [InlineData("published")]
    [InlineData("failed")]
    [InlineData("archived")]
    public async Task Moving_AnythingButADraft_IsRefused(string status)
    {
        SignInForTheCalendar();
        var post = Have(status);

        var failure = await Assert.ThrowsAsync<ConflictException>(
            () => _service.SetPlannedDateAsync(post.Post.Id, new PlannedDateRequest(TestData.Now.AddDays(1)), Ct));

        Assert.Equal("invalid_transition", failure.Code);
        Assert.Empty(_calendar.ReceivedCalls());
    }

    [Fact]
    public async Task Moving_ADraftThatChangedMeanwhile_IsRefused()
    {
        SignInForTheCalendar();
        var post = Have("draft");
        _calendar.SetPlannedDateAsync(default, default, default, default, default).ReturnsForAnyArgs(false);

        var failure = await Assert.ThrowsAsync<ConflictException>(
            () => _service.SetPlannedDateAsync(post.Post.Id, new PlannedDateRequest(TestData.Now.AddDays(1)), Ct));

        Assert.Equal("invalid_transition", failure.Code);
    }

    [Fact]
    public async Task Moving_APostThatIsNotThere_IsNotFound()
    {
        SignInForTheCalendar();

        var failure = await Assert.ThrowsAsync<NotFoundException>(
            () => _service.SetPlannedDateAsync(Guid.NewGuid(), new PlannedDateRequest(TestData.Now.AddDays(1)), Ct));

        Assert.Equal("post_not_found", failure.Code);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(-1)]
    [InlineData(366)]
    public async Task Moving_ToNoDateThePastOrMoreThanAYearAhead_IsRefused(int? days)
    {
        SignInForTheCalendar();
        var post = Have("draft");
        var when = days is { } d ? TestData.Now.AddDays(d) : (DateTimeOffset?)null;

        var failure = await Assert.ThrowsAsync<BadRequestException>(
            () => _service.SetPlannedDateAsync(post.Post.Id, new PlannedDateRequest(when), Ct));

        Assert.Contains("plannedAt", failure.Errors!.Keys);
        Assert.Empty(_calendar.ReceivedCalls());
    }
}
