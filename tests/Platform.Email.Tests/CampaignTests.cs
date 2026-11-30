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
        DateTimeOffset? expectedUpdatedAt = null) =>
        new()
        {
            WorkspaceId = Workspace,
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
        Assert.Contains($"char_length(uid) BETWEEN 1 AND {ContactRules.MaxUid}", script);
        Assert.Contains($"char_length(full_name) BETWEEN 1 AND {ContactRules.MaxText}", script);
        Assert.Contains($"channel IN ({Quoted(CampaignValues.Channels)})", script);
        Assert.Contains($"status IN ({Quoted(CampaignValues.Statuses)})", script);
        Assert.Contains($"status IN ({Quoted(CampaignValues.ContactStatuses)})", script);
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

public sealed class ContactImportTests
{
    private const string Header = "UID,Customer Name,Customer Email,Mobile Number,Location,Product Name,Client Name,Status\n";

    private static Task<ContactFile> ReadAsync(string csv) =>
        ContactImport.ReadAsync(new MemoryStream(Encoding.UTF8.GetBytes(csv)), CancellationToken.None);

    [Fact]
    public async Task ARowIsCleanedUp()
    {
        var file = await ReadAsync(Header + " U1 , Asha ,ASHA@Example.com,+91 (98765) 43-210,Chennai,Pro,Acme,ACTIVE\n");

        var row = Assert.Single(file.Rows);
        Assert.Equal(
            new ContactValues("U1", "Asha", "asha@example.com", "+919876543210", "Chennai", "Pro", "Acme", "active"), row);
        Assert.Equal(0, file.Rejected);
    }

    [Fact]
    public async Task TheSampleFileIsAccepted() => Assert.Single((await ReadAsync(ContactImport.SampleCsv)).Rows);

    [Fact]
    public async Task OtherSpellingsOfTheHeadings_AndAnyOrder_AreUnderstood()
    {
        var file = await ReadAsync(
            "status;client_name;product;city;phone;email;name;customer_uid\nactive;Acme;Pro;Salem;9876543210;a@example.com;A;1\n");

        Assert.Equal("1", Assert.Single(file.Rows).Uid);
    }

    [Theory]
    [InlineData("U1,,a@example.com,9876543210,L,P,C,active", "Customer Name is empty.")]
    [InlineData("U1,A,nope,9876543210,L,P,C,active", "Customer Email is not an email address.")]
    [InlineData("U1,A,a@example.com,12345,L,P,C,active", "Mobile Number")]
    [InlineData("U1,A,a@example.com,9.19877E+11,L,P,C,active", "Mobile Number")]
    [InlineData("U1,A,a@example.com,9876543210,,P,C,active", "Location is empty.")]
    [InlineData("U1,A,a@example.com,9876543210,L,P,C,gold", "Status must be")]
    [InlineData("U1,\"A\nB\",a@example.com,9876543210,L,P,C,active", "must be on one line")]
    public async Task ABadRowIsLeftOutAndSaysWhy(string line, string expected)
    {
        var file = await ReadAsync(Header + line + "\n");

        Assert.Empty(file.Rows);
        Assert.Contains(expected, Assert.Single(file.Problems).Message);
    }

    [Fact]
    public async Task ARepeatedUidIsLeftOut_AndOnlyTheFirstHundredProblemsAreListed()
    {
        var csv = new StringBuilder(Header).Append("U1,A,a@example.com,9876543210,L,P,C,active\n");
        for (var i = 0; i < 150; i++)
        {
            csv.Append("U1,A,a@example.com,9876543210,L,P,C,active\n");
        }

        var file = await ReadAsync(csv.ToString());

        Assert.Single(file.Rows);
        Assert.Equal(150, file.Rejected);
        Assert.Equal(ContactImport.MaxProblemsReported, file.Problems.Count);
        Assert.Equal(3, file.Problems[0].Row);
    }

    [Fact]
    public async Task MissingColumnsAreNamed()
    {
        var error = await Assert.ThrowsAsync<BadRequestException>(() => ReadAsync("Name,Email\nA,a@example.com\n"));

        Assert.Equal("csv_missing_columns", error.Code);
        Assert.Contains("UID, Mobile Number, Location, Product Name, Client Name, Status", error.Message);
    }

    [Theory]
    [InlineData("")]
    [InlineData(Header)]
    public async Task AFileWithNoRowsIsRefused(string csv) =>
        Assert.Equal("csv_empty", (await Assert.ThrowsAsync<BadRequestException>(() => ReadAsync(csv))).Code);
}

public sealed class CampaignServiceTests
{
    private readonly ICampaignRepository _repository = Substitute.For<ICampaignRepository>();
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
        _repository.UpdateAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(CampaignWriteResult.Saved);
        _repository.ScheduleAsync(default, default, default, default, default, default, default)
            .ReturnsForAnyArgs(CampaignWriteResult.Saved);
        Stored(Make.Row());
    }

    private void Stored(CampaignRow? row) => _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs(row);

    private CampaignService Service(ITenantContext? tenant = null) =>
        new(_repository, tenant ?? Make.Everything(), new FixedTime(), _protector, Options.Create(_options),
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

    [Fact]
    public async Task OnlyADraftIsChangedOrDeleted()
    {
        Stored(Make.Row("scheduled"));

        Assert.Equal(
            "campaign_not_editable",
            await CodeAsync(() => Service().UpdateAsync(Guid.NewGuid(), Make.Request(expectedUpdatedAt: Make.Now), default)));
        Assert.Equal("campaign_not_deletable", await CodeAsync(() => Service().DeleteAsync(Guid.NewGuid(), default)));
        await _repository.DidNotReceiveWithAnyArgs().DeleteDraftAsync(default, default, default, default);
    }

    [Fact]
    public async Task AnEditNamesTheVersionItStartedFrom()
    {
        await Assert.ThrowsAsync<BadRequestException>(() => Service().UpdateAsync(Guid.NewGuid(), Make.Request(), default));

        _repository.UpdateAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(CampaignWriteResult.Changed);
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
        foreach (var controller in new[] { typeof(CampaignsController), typeof(ContactsController) })
        {
            foreach (var action in controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
            {
                var policy = action.GetCustomAttribute<AuthorizeAttribute>()?.Policy;
                Assert.True(policy?.StartsWith(PolicyNames.PermissionPrefix, StringComparison.Ordinal), $"{controller.Name}.{action.Name}");
                Assert.Contains(policy![PolicyNames.PermissionPrefix.Length..], PermissionKeys.All);
            }
        }
    }
}

public sealed class ContactServiceTests
{
    private readonly IContactRepository _repository = Substitute.For<IContactRepository>();

    public ContactServiceTests()
    {
        _repository.OrganizationHasCampaignsAsync(default, default, default).ReturnsForAnyArgs(true);
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.ImportAsync(default, default, default, default!, default).ReturnsForAnyArgs(new ContactImportCounts(1, 0));
    }

    private ContactService Service(ITenantContext? tenant = null) =>
        new(_repository, tenant ?? Make.Everything(), NullLogger<ContactService>.Instance);

    private static MemoryStream Csv() => new(Encoding.UTF8.GetBytes(ContactImport.SampleCsv));

    [Fact]
    public async Task ReadingAndChangingNeedTheirOwnPermissions()
    {
        var viewer = Service(Make.Tenant(PermissionKeys.ContactsView));

        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.ImportAsync(Make.Workspace, Csv(), 10, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.DeleteAsync(Guid.NewGuid(), default));
        await Assert.ThrowsAsync<ForbiddenException>(
            () => Service(Make.Tenant()).ListAsync(new ContactListQuery(Make.Workspace), default));
    }

    [Fact]
    public async Task AFileIsImportedIntoTheChosenWorkspaceOfTheCallersOrganization()
    {
        var result = await Service().ImportAsync(Make.Workspace, Csv(), 100, default);

        Assert.Equal((1, 0, 0), (result.Added, result.Updated, result.Rejected));
        await _repository.Received(1).ImportAsync(
            Make.Agency, Make.User, Make.Workspace, Arg.Is<IReadOnlyList<ContactValues>>(rows => rows.Count == 1), default);
    }

    private static SaveContactRequest Form(string? email = "A@Example.com", DateTimeOffset? expected = null) => new()
    {
        WorkspaceId = Make.Workspace,
        Uid = " C1 ",
        Name = "Asha",
        Email = email,
        Mobile = "98765 43210",
        Location = "Chennai",
        ProductName = "Pro",
        ClientName = "Acme",
        Status = "Active",
        ExpectedUpdatedAt = expected
    };

    private void Stored() => _repository.FindAsync(default, default, default, default)
        .ReturnsForAnyArgs(new ContactRow { Id = Guid.NewGuid(), WorkspaceId = Make.Workspace, Uid = "C1", UpdatedAt = Make.Now });

    [Fact]
    public async Task OneContactIsCheckedAndCleanedAsARowOfAFileIs()
    {
        Stored();
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(ContactWriteResult.Saved);

        await Service().AddAsync(Form(), default);

        await _repository.Received(1).InsertAsync(
            Make.Agency, Make.User, Make.Workspace, Arg.Any<Guid>(),
            new ContactValues("C1", "Asha", "a@example.com", "9876543210", "Chennai", "Pro", "Acme", "active"), default);
    }

    [Fact]
    public async Task EveryWrongFieldIsReportedUnderItsOwnName()
    {
        var error = await Assert.ThrowsAsync<BadRequestException>(() => Service().AddAsync(new SaveContactRequest(), default));

        Assert.Equal(
            ["clientName", "email", "location", "mobile", "name", "productName", "status", "uid", "workspaceId"],
            error.Errors!.Keys.Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(ContactWriteResult.UidTaken, "contact_exists")]
    [InlineData(ContactWriteResult.Changed, "contact_changed")]
    [InlineData(ContactWriteResult.NotFound, "contact_not_found")]
    public async Task AnEditThatCannotBeWrittenSaysWhy(ContactWriteResult result, string code)
    {
        Stored();
        _repository.UpdateAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(result);

        var error = await Assert.ThrowsAnyAsync<AppException>(
            () => Service().UpdateAsync(Guid.NewGuid(), Form(expected: Make.Now), default));

        Assert.Equal(code, error.Code);
    }

    [Fact]
    public async Task AnEditNeedsAnExistingContactAndTheVersionItStartedFrom()
    {
        await Assert.ThrowsAsync<NotFoundException>(() => Service().UpdateAsync(Guid.NewGuid(), Form(expected: Make.Now), default));

        Stored();
        await Assert.ThrowsAsync<BadRequestException>(() => Service().UpdateAsync(Guid.NewGuid(), Form(), default));
        await _repository.DidNotReceiveWithAnyArgs().UpdateAsync(default, default, default, default!, default, default);
    }

    [Fact]
    public async Task AddingAndEditingNeedTheManagePermission()
    {
        var viewer = Service(Make.Tenant(PermissionKeys.ContactsView));

        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.AddAsync(Form(), default));
        await Assert.ThrowsAsync<ForbiddenException>(() => viewer.UpdateAsync(Guid.NewGuid(), Form(), default));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(ContactImport.MaxFileBytes + 1)]
    public async Task AnEmptyOrTooLargeFileIsRefused(long length) =>
        await Assert.ThrowsAsync<BadRequestException>(() => Service().ImportAsync(Make.Workspace, Csv(), length, default));

    [Fact]
    public async Task NothingIsImportedIntoSomebodyElsesWorkspace()
    {
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);

        await Assert.ThrowsAsync<NotFoundException>(() => Service().ImportAsync(Make.Workspace, Csv(), 100, default));
        await _repository.DidNotReceiveWithAnyArgs().ImportAsync(default, default, default, default!, default);
    }
}
