using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Logging.Abstractions;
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
using Platform.Helpers.Validation;

namespace Platform.Email.Tests;

file static class Make
{
    public static readonly Guid Agency = Guid.NewGuid();
    public static readonly Guid User = Guid.NewGuid();
    public static readonly Guid Workspace = Guid.NewGuid();
    public static readonly DateTimeOffset Now = new(2026, 11, 30, 12, 0, 0, TimeSpan.Zero);

    public static JsonElement Doc(string text)
    {
        using var document = JsonDocument.Parse(
            $$"""{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":{{JsonSerializer.Serialize(text)}} }]}]}""");
        return document.RootElement.Clone();
    }

    public static SaveCampaignRequest Request(
        string? name = "News", string? subject = "Hello", string? channel = "email", CampaignAudienceRequest? audience = null,
        DateTimeOffset? expectedUpdatedAt = null, Guid? workspaceId = null) =>
        new()
        {
            WorkspaceId = workspaceId ?? Workspace,
            Channel = channel,
            Name = name,
            Subject = subject,
            BodyDoc = Doc("Body"),
            Audience = audience,
            ExpectedUpdatedAt = expectedUpdatedAt
        };

    public static CampaignRow Row(string status = "draft", string text = "Body", int recipients = 3) => new()
    {
        Id = Guid.NewGuid(),
        WorkspaceId = Workspace,
        Name = "News",
        Subject = "Hello",
        BodyDoc = Doc(text).GetRawText(),
        BodyText = text,
        Audience = "{}",
        Status = status,
        Recipients = recipients,
        UpdatedAt = Now
    };

    public static ITenantContext Tenant(params string[] permissions)
    {
        var tenant = Substitute.For<ITenantContext>();
        tenant.RequireAgencyId().Returns(Agency);
        tenant.RequireUserId().Returns(User);
        tenant.HasPermission(Arg.Any<string>()).Returns(call => permissions.Contains(call.Arg<string>()));
        return tenant;
    }

    public static ITenantContext Everything() => Tenant([.. PermissionKeys.All]);
}

file sealed class FixedTime : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => Make.Now;
}

public sealed class CampaignRulesTests
{
    private static CampaignValuesToSave? Check(SaveCampaignRequest request, out ValidationErrors errors)
    {
        errors = new ValidationErrors();
        return CampaignRules.Check(request, Make.Now, errors);
    }

    [Fact]
    public void ADraftNeedsANameAndASubject_NotAMessage()
    {
        var values = Check(new SaveCampaignRequest { WorkspaceId = Make.Workspace, Name = " News ", Subject = "Hi" }, out var errors);

        Assert.False(errors.Any);
        Assert.Equal("News", values!.Name);
        Assert.Equal("email", values.Channel);
        Assert.Equal(string.Empty, values.BodyText);
    }

    [Fact]
    public void EveryProblemIsReportedUnderItsField()
    {
        Check(new SaveCampaignRequest { Name = " ", Subject = "a\r\nBcc: x", Channel = "pigeon" }, out var errors);

        Assert.Equal(["channel", "name", "subject", "workspaceId"], errors.ToDictionary().Keys.Order());
    }

    [Fact]
    public void TheAudienceIsTrimmed_AndRepeatsInAnotherLetterCaseAreLeftOut()
    {
        var values = Check(
            Make.Request(audience: new CampaignAudienceRequest { Locations = [" Chennai ", "chennai", "Salem"] }), out _);

        Assert.Equal("""{"locations":["Chennai","Salem"],"productNames":[],"clientNames":[]}""", values!.Audience);
    }

    [Theory]
    [InlineData("")]
    [InlineData("a\nb")]
    public void AnAudienceValueThatIsNotOne_IsRefused(string value)
    {
        Check(Make.Request(audience: new CampaignAudienceRequest { ClientNames = [value] }), out var errors);

        Assert.Contains("audience", errors.ToDictionary().Keys);
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(30, false)]
    [InlineData(120, true)]
    [InlineData(400 * 24 * 60 * 60, false)]
    public void AScheduleIsAtLeastAMinuteAndAtMostAYearAhead(int seconds, bool allowed)
    {
        var errors = new ValidationErrors();
        CampaignRules.CheckScheduleTime(Make.Now.AddSeconds(seconds), Make.Now, errors);

        Assert.Equal(allowed, !errors.Any);
    }

    [Fact]
    public void TheLimitsAndWordsAreTheTablesOwn()
    {
        var script = Script();

        Assert.Contains($"char_length(name) BETWEEN 1 AND {CampaignRules.MaxName}", script);
        Assert.Contains($"char_length(subject) <= {CampaignRules.MaxSubject}", script);
        Assert.Contains($"char_length(preview_text) <= {CampaignRules.MaxPreviewText}", script);
        Assert.Contains($"channel IN ({Quoted(CampaignValues.Channels)})", script);
        Assert.Contains($"status IN ({Quoted(CampaignValues.Statuses)})", script);
    }

    private static string Quoted(IEnumerable<string> values) => string.Join(", ", values.Select(v => $"'{v}'"));

    private static string Script()
    {
        using var stream = typeof(Platform.Infrastructure.Data.WorkspaceSql).Assembly
            .GetManifestResourceStream("Migrations.020_campaigns.sql")!;
        using var reader = new StreamReader(stream);
        return Regex.Replace(reader.ReadToEnd(), @"\r\n", "\n");
    }
}

public sealed class CampaignServiceTests
{
    private readonly ICampaignRepository _repository = Substitute.For<ICampaignRepository>();
    private readonly IEmailImageRepository _images = NoImages();

    private readonly ISmtpPasswordProtector _protector = Substitute.For<ISmtpPasswordProtector>();
    private readonly EmailOptions _options = new() { PublicBaseUrl = "https://mail.example.com" };

    public CampaignServiceTests()
    {
        _protector.IsConfigured.Returns(true);
        _repository.HasEmailHostingAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.OrganizationHasCampaignsAsync(default, default, default).ReturnsForAnyArgs(true);
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _repository.InsertAsync(default, default, default, default!, default).ReturnsForAnyArgs(CampaignWriteResult.Saved);
        _repository.UpdateAsync(default, default, default, default!, default!, default, default).ReturnsForAnyArgs(CampaignWriteResult.Saved);
        _repository.ScheduleAsync(default, default, default, default, default, default, default)
            .ReturnsForAnyArgs(CampaignWriteResult.Saved);
        Stored(Make.Row());
    }

    private static IEmailImageRepository NoImages()
    {
        var images = Substitute.For<IEmailImageRepository>();
        images.LoadAsync(default, default, default!, default).ReturnsForAnyArgs([]);
        return images;
    }

    private readonly IEmailLayoutRepository _layouts = Substitute.For<IEmailLayoutRepository>();

    private void Stored(CampaignRow? row) => _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs(row);

    private CampaignService Service(ITenantContext? tenant = null) =>
        new(_repository, _images, _layouts, tenant ?? Make.Everything(), new FixedTime(), _protector, Options.Create(_options),
            NullLogger<CampaignService>.Instance);

    private static ScheduleCampaignRequest At(TimeSpan ahead) =>
        new() { ScheduledAt = Make.Now + ahead, ExpectedUpdatedAt = Make.Now };

    private static async Task<string?> CodeAsync(Func<Task> work) => (await Assert.ThrowsAnyAsync<AppException>(work)).Code;

    [Fact]
    public async Task EveryActionNeedsItsPermission()
    {
        var service = Service(Make.Tenant());
        var id = Guid.NewGuid();
        Func<Task>[] actions =
        [
            () => service.ListAsync(new CampaignListQuery(), default),
            () => service.GetAsync(id, default),
            () => service.CreateAsync(Make.Request(), default),
            () => service.UpdateAsync(id, Make.Request(), default),
            () => service.DuplicateAsync(id, default),
            () => service.DeleteAsync(id, default),
            () => service.ScheduleAsync(id, At(TimeSpan.FromHours(1)), default),
            () => service.UnscheduleAsync(id, default),
            () => service.PreviewAsync(id, default),
            () => service.AudienceOptionsAsync(Make.Workspace, default),
            () => service.CountAudienceAsync(new AudienceCountRequest { WorkspaceId = Make.Workspace }, default),
            () => service.CalendarAsync(Month(), default),
            () => service.SetPlannedDateAsync(id, MoveTo(TimeSpan.FromHours(1)), default),
            () => service.RescheduleAsync(id, MoveTo(TimeSpan.FromHours(1)), default)
        ];

        foreach (var action in actions)
        {
            await Assert.ThrowsAsync<ForbiddenException>(action);
        }
    }

    [Fact]
    public async Task ACreatorIsRefused_WhateverPermissionsTheyHold()
    {
        _repository.OrganizationHasCampaignsAsync(default, default, default).ReturnsForAnyArgs(false);

        Assert.Equal("campaigns_not_available", await CodeAsync(() => Service().CreateAsync(Make.Request(), default)));
    }

    [Fact]
    public async Task OnlyEmailCanBeWritten() =>
        Assert.Equal("channel_not_available", await CodeAsync(() => Service().CreateAsync(Make.Request(channel: "sms"), default)));

    [Fact]
    public async Task WritingAndSchedulingNeedEmailEnabled()
    {
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        Assert.Equal("platform_not_enabled", await CodeAsync(() => Service().CreateAsync(Make.Request(), default)));
        Assert.Equal(
            "platform_not_enabled", await CodeAsync(() => Service().ScheduleAsync(Guid.NewGuid(), At(TimeSpan.FromHours(1)), default)));
    }

    [Fact]
    public async Task AnUnknownWorkspaceIsNotFound()
    {
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);

        Assert.Equal("workspace_not_found", await CodeAsync(() => Service().CreateAsync(Make.Request(), default)));
    }

    [Theory]
    [InlineData("sending")]
    [InlineData("sent")]
    public async Task ACampaignBeingSentOrSentIsNeverChanged(string status)
    {
        Stored(Make.Row(status));

        Assert.Equal(
            "campaign_not_editable",
            await CodeAsync(() => Service().UpdateAsync(Guid.NewGuid(), Make.Request(expectedUpdatedAt: Make.Now), default)));
        await _repository.DidNotReceiveWithAnyArgs().UpdateAsync(default, default, default, default!, default!, default, default);
    }

    [Theory]
    [InlineData("draft")]
    [InlineData("scheduled")]
    [InlineData("failed")]
    public async Task ADraftAScheduledAndAFailedCampaignCanBeEdited_AndTheServerIsToldWhichOneItWas(string status)
    {
        Stored(Make.Row(status));
        _repository.CountRecipientsAsync(default, default, default, default!, default).ReturnsForAnyArgs(2);

        await Service().UpdateAsync(Guid.NewGuid(), Make.Request(expectedUpdatedAt: Make.Now), default);

        await _repository.Received(1).UpdateAsync(
            Make.Agency, Make.User, Arg.Any<Guid>(), status, Arg.Any<CampaignValuesToSave>(), Make.Now, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task AScheduledCampaignStillNeedsSomebodyToSendTo_AndKeepsItsProductOrClient()
    {
        Stored(Make.Row("scheduled"));
        _repository.CountRecipientsAsync(default, default, default, default!, default).ReturnsForAnyArgs(0);

        Assert.Equal(
            "no_recipients",
            await CodeAsync(() => Service().UpdateAsync(Guid.NewGuid(), Make.Request(expectedUpdatedAt: Make.Now), default)));

        _repository.CountRecipientsAsync(default, default, default, default!, default).ReturnsForAnyArgs(2);
        Assert.Equal(
            "campaign_workspace_locked",
            await CodeAsync(() => Service().UpdateAsync(
                Guid.NewGuid(), Make.Request(workspaceId: Guid.NewGuid(), expectedUpdatedAt: Make.Now), default)));
        await _repository.DidNotReceiveWithAnyArgs().UpdateAsync(default, default, default, default!, default!, default, default);
    }

    [Fact]
    public async Task OnlyADraftIsDeleted()
    {
        Stored(Make.Row("scheduled"));

        Assert.Equal("campaign_not_deletable", await CodeAsync(() => Service().DeleteAsync(Guid.NewGuid(), default)));
        await _repository.DidNotReceiveWithAnyArgs().DeleteDraftAsync(default, default, default, default);
    }

    [Fact]
    public async Task AnEditNamesTheVersionItStartedFrom()
    {
        await Assert.ThrowsAsync<BadRequestException>(() => Service().UpdateAsync(Guid.NewGuid(), Make.Request(), default));

        _repository.UpdateAsync(default, default, default, default!, default!, default, default).ReturnsForAnyArgs(CampaignWriteResult.Changed);
        Assert.Equal(
            "campaign_changed",
            await CodeAsync(() => Service().UpdateAsync(Guid.NewGuid(), Make.Request(expectedUpdatedAt: Make.Now), default)));
    }

    [Fact]
    public async Task SchedulingNeedsAFutureTime_AMessage_AndSomebodyToSendTo()
    {
        await Assert.ThrowsAsync<BadRequestException>(() => Service().ScheduleAsync(Guid.NewGuid(), At(TimeSpan.Zero), default));

        Stored(Make.Row(text: ""));
        await Assert.ThrowsAsync<BadRequestException>(
            () => Service().ScheduleAsync(Guid.NewGuid(), At(TimeSpan.FromHours(1)), default));

        Stored(Make.Row(recipients: 0));
        Assert.Equal("no_recipients", await CodeAsync(() => Service().ScheduleAsync(Guid.NewGuid(), At(TimeSpan.FromHours(1)), default)));

        await _repository.DidNotReceiveWithAnyArgs().ScheduleAsync(default, default, default, default, default, default, default);
    }

    [Fact]
    public async Task SchedulingNeedsAServerThatCanSend_AndAnEmailHostingForTheProduct()
    {
        Task Schedule() => Service().ScheduleAsync(Guid.NewGuid(), At(TimeSpan.FromHours(1)), default);

        _options.PublicBaseUrl = "";
        Assert.Equal("sending_not_configured", await CodeAsync(Schedule));

        _options.PublicBaseUrl = "https://mail.example.com";
        _protector.IsConfigured.Returns(false);
        Assert.Equal("sending_not_configured", await CodeAsync(Schedule));

        _protector.IsConfigured.Returns(true);
        _repository.HasEmailHostingAsync(default, default, default, default).ReturnsForAnyArgs(false);
        Assert.Equal("no_email_hosting", await CodeAsync(Schedule));

        await _repository.DidNotReceiveWithAnyArgs().ScheduleAsync(default, default, default, default, default, default, default);
    }

    [Theory]
    [InlineData("draft", 0, false)]
    [InlineData("scheduled", 0, false)]
    [InlineData("draft", 2, true)]
    [InlineData("sending", 0, true)]
    [InlineData("sent", 2, true)]
    [InlineData("failed", 0, true)]
    public async Task WhatSendingDidIsShownOnceThereIsSomethingToShow(string status, int sent, bool shown)
    {
        var row = Make.Row(status);
        row.SentCount = sent;
        Stored(row);

        var campaign = await Service().GetAsync(row.Id, default);

        Assert.Equal(shown, campaign.Send is not null);
    }

    [Fact]
    public async Task WhoOpenedAndWhoClicked_ReachTheCampaignAndTheList()
    {
        var row = Make.Row("sent");
        (row.SentCount, row.TrackedCount, row.OpenedCount, row.ClickedCount) = (5, 4, 3, 1);
        Stored(row);

        var campaign = await Service().GetAsync(row.Id, default);

        Assert.Equal(new CampaignSendResponse(5, 0, 0, null, null, 4, 3, 1), campaign.Send);

        var listed = new CampaignListRow
        {
            Id = row.Id, WorkspaceId = row.WorkspaceId, Status = "sent", SentCount = 5, TrackedCount = 4, OpenedCount = 3, ClickedCount = 1
        };
        var draft = new CampaignListRow { Id = Guid.NewGuid(), WorkspaceId = row.WorkspaceId, Status = "draft" };
        _repository.ListAsync(default, default, default!, default).ReturnsForAnyArgs(
            new CampaignPage([listed, draft], 2, new Dictionary<string, int>()));

        var page = await Service().ListAsync(new CampaignListQuery(), default);

        Assert.Equal(new CampaignSendResponse(5, 0, 0, null, null, 4, 3, 1), page.Items[0].Send);
        Assert.Null(page.Items[1].Send);
    }

    [Fact]
    public async Task ADraftThatIsReadyIsScheduled()
    {
        await Service().ScheduleAsync(Guid.NewGuid(), At(TimeSpan.FromHours(1)), default);

        await _repository.Received(1).ScheduleAsync(
            Make.Agency, Make.User, Arg.Any<Guid>(), Make.Workspace, Make.Now.AddHours(1), Make.Now, default);
    }

    [Fact]
    public async Task ACopyIsADraftWithNoTime()
    {
        var source = Make.Row("scheduled");
        source.ScheduledAt = Make.Now.AddDays(1);
        Stored(source);

        await Service().DuplicateAsync(source.Id, default);

        await _repository.Received(1).InsertAsync(
            Make.Agency, Make.User, Arg.Any<Guid>(),
            Arg.Is<CampaignValuesToSave>(v => v.Name == "Copy of News" && v.ScheduledAt == null), default);
    }

    private static CampaignCalendarQuery Month() => new(Make.Now, Make.Now.AddDays(31));

    private static CampaignTimeRequest MoveTo(TimeSpan ahead) => new() { ScheduledAt = Make.Now + ahead };

    [Fact]
    public async Task TheCalendarNeedsASensibleRange()
    {
        await Assert.ThrowsAsync<BadRequestException>(() => Service().CalendarAsync(new CampaignCalendarQuery(), default));
        await Assert.ThrowsAsync<BadRequestException>(
            () => Service().CalendarAsync(new CampaignCalendarQuery(Make.Now, Make.Now.AddDays(63)), default));
        await Assert.ThrowsAsync<BadRequestException>(
            () => Service().CalendarAsync(new CampaignCalendarQuery(Make.Now, Make.Now), default));
    }

    [Fact]
    public async Task TheCalendarCutsWhatDoesNotFit_AndSaysSo()
    {
        var rows = Enumerable.Range(0, CampaignService.MaxCalendarItems + 1)
            .Select(_ => new CampaignCalendarRow { Id = Guid.NewGuid(), At = Make.Now })
            .ToList();
        _repository.CalendarAsync(default, default, default, default, default, default, default).ReturnsForAnyArgs(rows);

        var answer = await Service().CalendarAsync(Month(), default);

        Assert.Equal(CampaignService.MaxCalendarItems, answer.Items.Count);
        Assert.True(answer.Truncated);
        Assert.True(answer.EmailEnabled);
    }

    [Theory]
    [InlineData("draft")]
    [InlineData("scheduled")]
    public async Task ACampaignIsMovedOnlyByTheCallForItsStatus(string status)
    {
        Stored(Make.Row(status));
        _repository.SetTimeAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(true);
        var request = MoveTo(TimeSpan.FromDays(2));
        Task Plan() => Service().SetPlannedDateAsync(Guid.NewGuid(), request, default);
        Task Reschedule() => Service().RescheduleAsync(Guid.NewGuid(), request, default);

        await (status == "draft" ? Plan() : Reschedule());
        await Assert.ThrowsAsync<ConflictException>(status == "draft" ? Reschedule : Plan);

        await _repository.Received(1).SetTimeAsync(
            Make.Agency, Make.User, Arg.Any<Guid>(), status, Make.Now.AddDays(2), default);
    }

    [Fact]
    public async Task MovingNeedsAFutureTime_EmailEnabled_AndForAScheduledOneSomebodyToSendTo()
    {
        await Assert.ThrowsAsync<BadRequestException>(
            () => Service().SetPlannedDateAsync(Guid.NewGuid(), MoveTo(TimeSpan.Zero), default));

        Stored(Make.Row("scheduled", recipients: 0));
        Assert.Equal(
            "no_recipients", await CodeAsync(() => Service().RescheduleAsync(Guid.NewGuid(), MoveTo(TimeSpan.FromHours(1)), default)));

        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);
        Assert.Equal(
            "platform_not_enabled",
            await CodeAsync(() => Service().RescheduleAsync(Guid.NewGuid(), MoveTo(TimeSpan.FromHours(1)), default)));

        await _repository.DidNotReceiveWithAnyArgs().SetTimeAsync(default, default, default, default!, default, default);
    }

    [Fact]
    public async Task AMoveThatLostARaceIsRefused()
    {
        _repository.SetTimeAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(false);

        Assert.Equal(
            "campaign_not_editable",
            await CodeAsync(() => Service().SetPlannedDateAsync(Guid.NewGuid(), MoveTo(TimeSpan.FromHours(1)), default)));
    }

    [Fact]
    public void EveryEndpointNamesAnExistingPermission()
    {
        foreach (var controller in new[] { typeof(CampaignsController) })
        {
            foreach (var action in controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                var policies = action.GetCustomAttributes<AuthorizeAttribute>().Select(attribute => attribute.Policy).ToList();
                Assert.True(policies.Count > 0, $"{controller.Name}.{action.Name}");
                foreach (var policy in policies)
                {
                    Assert.True(policy?.StartsWith(PolicyNames.PermissionPrefix, StringComparison.Ordinal), $"{controller.Name}.{action.Name}");
                    Assert.Contains(policy![PolicyNames.PermissionPrefix.Length..], PermissionKeys.All);
                }
            }
        }
    }
}

public sealed class CampaignSubjectDefaultTests
{
    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void ABlankSubjectLine_IsTheCampaignName(string? subject)
    {
        var errors = new Platform.Helpers.Validation.ValidationErrors();

        var values = CampaignRules.Check(
            new SaveCampaignRequest { WorkspaceId = Guid.NewGuid(), Name = " Spring sale ", Subject = subject, BodyDoc = JsonDocument.Parse("""{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Hi"}]}]}""").RootElement.Clone() },
            DateTimeOffset.UtcNow,
            errors);

        Assert.False(errors.Any);
        Assert.Equal("Spring sale", values!.Subject);
    }

    [Fact]
    public void ABlankNameAndSubject_AreBothReported()
    {
        var errors = new Platform.Helpers.Validation.ValidationErrors();

        CampaignRules.Check(new SaveCampaignRequest { WorkspaceId = Guid.NewGuid(), Name = " ", Subject = " " }, DateTimeOffset.UtcNow, errors);

        Assert.Contains("name", errors.ToDictionary().Keys);
        Assert.Contains("subject", errors.ToDictionary().Keys);
    }
}
