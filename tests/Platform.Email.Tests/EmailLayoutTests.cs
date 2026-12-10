using System.Reflection;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Platform.Email.Controllers;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Services;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Email.Tests;

public sealed class EmailLayoutServiceTests
{
    private static readonly Guid AgencyId = Guid.NewGuid();
    private static readonly Guid UserId = Guid.NewGuid();
    private static readonly Guid OwnerId = Guid.NewGuid();
    private static readonly CancellationToken Ct = CancellationToken.None;

    private readonly IEmailLayoutRepository _layouts = Substitute.For<IEmailLayoutRepository>();
    private readonly IEmailTemplateRepository _templates = Substitute.For<IEmailTemplateRepository>();
    private readonly ICampaignRepository _campaigns = Substitute.For<ICampaignRepository>();

    public EmailLayoutServiceTests()
    {
        _templates.FindAsync(default, default, default, default).ReturnsForAnyArgs(new EmailTemplateRow { Id = OwnerId });
        _templates.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _campaigns.FindAsync(default, default, default, default).ReturnsForAnyArgs(new CampaignRow { Id = OwnerId, Status = "draft" });
        _campaigns.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _campaigns.OrganizationHasCampaignsAsync(default, default, default).ReturnsForAnyArgs(true);
        _layouts.SetAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(true);
    }

    private EmailLayoutService Service(ILogger<EmailLayoutService>? logger = null, params string[] permissions)
    {
        var tenant = Substitute.For<ITenantContext>();
        tenant.RequireAgencyId().Returns(AgencyId);
        tenant.RequireUserId().Returns(UserId);
        tenant.HasPermission(Arg.Any<string>()).Returns(call => permissions.Contains(call.Arg<string>()));
        return new EmailLayoutService(_layouts, _templates, _campaigns, tenant, logger ?? NullLogger<EmailLayoutService>.Instance);
    }

    private EmailLayoutService Everyone() => Service(null, [.. PermissionKeys.All]);

    private static SaveEmailLayoutRequest Layout(string json = """{"objects":[],"frame":{"width":552,"height":800}}""")
    {
        using var document = JsonDocument.Parse(json);
        return new SaveEmailLayoutRequest { Layout = document.RootElement.Clone() };
    }

    private static string Big() => "{\"x\":\"" + new string('a', EmailLibraryRules.MaxLayoutBytes) + "\"}";

    [Fact]
    public async Task ATemplatesLayout_IsReadAsItWasKept()
    {
        _layouts.GetAsync(AgencyId, UserId, EmailLayoutKind.Template, OwnerId, Ct).Returns("""{"objects":[{"type":"StaticText"}]}""");

        var answer = await Everyone().GetTemplateLayoutAsync(OwnerId, Ct);

        Assert.Equal("StaticText", answer.Layout!.Value.GetProperty("objects")[0].GetProperty("type").GetString());
    }

    [Fact]
    public async Task ATemplateWrittenAsText_HasNoLayout()
    {
        _layouts.GetAsync(default, default, default, default, default).ReturnsForAnyArgs((string?)null);

        Assert.Null((await Everyone().GetTemplateLayoutAsync(OwnerId, Ct)).Layout);
    }

    [Fact]
    public async Task AnUnknownTemplate_HasNoLayoutToRead_AndNoneToKeep()
    {
        _templates.FindAsync(default, default, default, default).ReturnsForAnyArgs((EmailTemplateRow?)null);

        var read = await Assert.ThrowsAsync<NotFoundException>(() => Everyone().GetTemplateLayoutAsync(OwnerId, Ct));
        var write = await Assert.ThrowsAsync<NotFoundException>(() => Everyone().SaveTemplateLayoutAsync(OwnerId, Layout(), Ct));

        Assert.Equal("email_template_not_found", read.Code);
        Assert.Equal("email_template_not_found", write.Code);
        await _layouts.DidNotReceiveWithAnyArgs().SetAsync(default, default, default, default, default!, default);
    }

    [Fact]
    public async Task KeepingATemplatesLayout_NeedsTheManagePermission_AndReadingNeedsView()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            Service(null, PermissionKeys.EmailTemplatesView).SaveTemplateLayoutAsync(OwnerId, Layout(), Ct));
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            Service(null, PermissionKeys.EmailTemplatesManage).GetTemplateLayoutAsync(OwnerId, Ct));

        await _layouts.DidNotReceiveWithAnyArgs().SetAsync(default, default, default, default, default!, default);
    }

    [Fact]
    public async Task ATemplatesLayout_IsKeptForTheOrganizationAndUser_AsSent()
    {
        var request = Layout();

        await Everyone().SaveTemplateLayoutAsync(OwnerId, request, Ct);

        await _layouts.Received(1).SetAsync(
            AgencyId, UserId, EmailLayoutKind.Template, OwnerId, request.Layout!.Value.GetRawText(), Ct);
    }

    [Fact]
    public async Task WithEmailNotEnabled_NoLayoutIsKept()
    {
        _templates.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        var error = await Assert.ThrowsAsync<ConflictException>(() => Everyone().SaveTemplateLayoutAsync(OwnerId, Layout(), Ct));

        Assert.Equal("platform_not_enabled", error.Code);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("\"text\"")]
    [InlineData("5")]
    public async Task ALayoutThatIsNotAnObject_IsRefused_ForEitherKind(string json)
    {
        var request = Layout(json);

        await Assert.ThrowsAsync<BadRequestException>(() => Everyone().SaveTemplateLayoutAsync(OwnerId, request, Ct));
        await Assert.ThrowsAsync<BadRequestException>(() => Everyone().SaveCampaignLayoutAsync(OwnerId, request, Ct));
        await Assert.ThrowsAsync<BadRequestException>(() => Everyone().SaveTemplateLayoutAsync(OwnerId, new SaveEmailLayoutRequest(), Ct));
    }

    [Fact]
    public async Task TheLimitIsCountedInBytesOfTheJsonAsSent_NotInCharacters()
    {
        // 300,000 characters of 3 bytes each is 900,000 bytes: under the limit as characters, over it as bytes.
        var wide = Layout("{\"x\":\"" + new string('€', 300_000) + "\"}");
        var exact = Layout(Big());

        await Assert.ThrowsAsync<BadRequestException>(() => Everyone().SaveTemplateLayoutAsync(OwnerId, wide, Ct));
        await Assert.ThrowsAsync<BadRequestException>(() => Everyone().SaveCampaignLayoutAsync(OwnerId, exact, Ct));
        await _layouts.DidNotReceiveWithAnyArgs().SetAsync(default, default, default, default, default!, default);
    }

    [Fact]
    public async Task ARepositoryThatFindsNoOwner_IsNotFound()
    {
        _layouts.SetAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(false);

        var template = await Assert.ThrowsAsync<NotFoundException>(() => Everyone().SaveTemplateLayoutAsync(OwnerId, Layout(), Ct));
        var campaign = await Assert.ThrowsAsync<NotFoundException>(() => Everyone().SaveCampaignLayoutAsync(OwnerId, Layout(), Ct));

        Assert.Equal("email_template_not_found", template.Code);
        Assert.Equal("campaign_not_found", campaign.Code);
    }

    [Theory]
    [InlineData("draft", true)]
    [InlineData("scheduled", true)]
    [InlineData("failed", true)]
    [InlineData("sending", false)]
    [InlineData("sent", false)]
    public async Task ACampaignsLayout_CanBeKeptOnlyWhileTheCampaignCanBeEdited(string status, bool allowed)
    {
        _campaigns.FindAsync(default, default, default, default).ReturnsForAnyArgs(new CampaignRow { Id = OwnerId, Status = status });

        if (allowed)
        {
            await Everyone().SaveCampaignLayoutAsync(OwnerId, Layout(), Ct);
            await _layouts.Received(1).SetAsync(AgencyId, UserId, EmailLayoutKind.Campaign, OwnerId, Arg.Any<string>(), Ct);
        }
        else
        {
            var error = await Assert.ThrowsAsync<ConflictException>(() => Everyone().SaveCampaignLayoutAsync(OwnerId, Layout(), Ct));
            Assert.Equal("campaign_not_editable", error.Code);
            await _layouts.DidNotReceiveWithAnyArgs().SetAsync(default, default, default, default, default!, default);
        }
    }

    [Fact]
    public async Task ACampaignsLayout_NeedsTheCampaignPermissions_AndACompanyOrAgency()
    {
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            Service(null, PermissionKeys.CampaignsView).SaveCampaignLayoutAsync(OwnerId, Layout(), Ct));
        await Assert.ThrowsAsync<ForbiddenException>(() =>
            Service(null, PermissionKeys.CampaignsCreate).GetCampaignLayoutAsync(OwnerId, Ct));

        _campaigns.OrganizationHasCampaignsAsync(default, default, default).ReturnsForAnyArgs(false);
        var creator = await Assert.ThrowsAsync<ConflictException>(() => Everyone().GetCampaignLayoutAsync(OwnerId, Ct));
        Assert.Equal("campaigns_not_available", creator.Code);
    }

    [Fact]
    public async Task NothingOfTheDesignIsLogged_OnlyIds()
    {
        var logger = new CapturingLogger();
        await Service(logger, [.. PermissionKeys.All]).SaveTemplateLayoutAsync(
            OwnerId, Layout("""{"objects":[{"text":"Secret offer"}]}"""), Ct);

        Assert.NotEmpty(logger.Lines);
        Assert.All(logger.Lines, line => Assert.DoesNotContain("Secret offer", line));
    }

    private sealed class CapturingLogger : ILogger<EmailLayoutService>
    {
        public List<string> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add(formatter(state, exception));
    }
}

public sealed class EmailLayoutEndpointTests
{
    private static string[] Policies(Type controller, string action)
    {
        var method = controller.GetMethod(action)!;
        return [.. method.GetCustomAttributes<AuthorizeAttribute>().Select(attribute => attribute.Policy!)];
    }

    [Fact]
    public void TheLayoutRoutes_NameThePermissionsOfTheEmailTheyBelongTo()
    {
        Assert.Equal([PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesView], Policies(typeof(EmailTemplatesController), nameof(EmailTemplatesController.GetLayout)));
        Assert.Equal([PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesManage], Policies(typeof(EmailTemplatesController), nameof(EmailTemplatesController.SaveLayout)));
        Assert.Equal([PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView], Policies(typeof(CampaignsController), nameof(CampaignsController.GetLayout)));
        Assert.Equal([PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate], Policies(typeof(CampaignsController), nameof(CampaignsController.SaveLayout)));
    }

    [Theory]
    [InlineData(typeof(EmailTemplatesController), "{id:guid}/layout")]
    [InlineData(typeof(CampaignsController), "{id:guid}/layout")]
    public void TheLayoutRoutes_AreGetAndPutOnTheSamePath(Type controller, string template)
    {
        var get = controller.GetMethod("GetLayout")!.GetCustomAttribute<HttpGetAttribute>()!;
        var put = controller.GetMethod("SaveLayout")!.GetCustomAttribute<HttpPutAttribute>()!;

        Assert.Equal(template, get.Template);
        Assert.Equal(template, put.Template);
    }

    [Fact]
    public void ASavedLayout_HasARequestLimit_AndIsNeverCached()
    {
        var save = typeof(EmailTemplatesController).GetMethod(nameof(EmailTemplatesController.SaveLayout))!;
        var read = typeof(EmailTemplatesController).GetMethod(nameof(EmailTemplatesController.GetLayout))!;

        Assert.NotNull(save.GetCustomAttribute<Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute>());
        Assert.True(read.GetCustomAttribute<ResponseCacheAttribute>()!.NoStore);
        Assert.True(EmailLibraryRules.MaxLayoutRequestBytes > EmailLibraryRules.MaxLayoutBytes);
    }
}

public sealed class EmailLayoutMigrationScriptTests
{
    private static string Script()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var file = Path.Combine(directory.FullName, "src", "Platform.Core", "Infrastructure", "Migrations", "027_email_design_layouts.sql");
            if (File.Exists(file))
            {
                return File.ReadAllText(file);
            }
        }

        throw new FileNotFoundException("027_email_design_layouts.sql was not found above " + AppContext.BaseDirectory);
    }

    [Theory]
    [InlineData("email_template_layouts")]
    [InlineData("campaign_layouts")]
    public void EachLayoutTable_IsATenantTable_WithForcedRowLevelSecurity_AndNoRightsRemoved(string table)
    {
        var sql = Script();

        Assert.Contains($"CREATE TABLE IF NOT EXISTS {table}", sql);
        Assert.Contains($"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;", sql);
        Assert.Contains($"ALTER TABLE {table} FORCE ROW LEVEL SECURITY;", sql);
        Assert.Contains($"CREATE POLICY tenant_isolation ON {table}", sql);
        Assert.Contains("agency_id    uuid        NOT NULL REFERENCES agencies (id) ON DELETE CASCADE", sql);
    }

    [Fact]
    public void ALayoutGoesWithItsEmail_AndTheLimitIsTheOneTheServiceLeavesRoomFor()
    {
        var sql = Script();

        Assert.Contains("REFERENCES email_templates (id) ON DELETE CASCADE", sql);
        Assert.Contains("FOREIGN KEY (campaign_id, agency_id) REFERENCES campaigns (id, agency_id) ON DELETE CASCADE", sql);
        Assert.Equal(2, System.Text.RegularExpressions.Regex.Matches(sql, System.Text.RegularExpressions.Regex.Escape("octet_length(layout_doc::text) <= 1048576")).Count);
        Assert.True(EmailLibraryRules.MaxLayoutBytes * 1.1 < 1_048_576);
    }

    [Fact]
    public void TheRepositoryWritesOnlyThroughTheTablesOfTheScript()
    {
        var repository = File.ReadAllText(Path.Combine(
            AppContext.BaseDirectory, "..", "..", "..", "..", "..", "src", "Platform.Email", "Repositories", "EmailLayoutRepository.cs"));
        var sql = Script();

        foreach (var table in new[] { "email_template_layouts", "campaign_layouts" })
        {
            Assert.Contains(table, repository);
            Assert.Contains(table, sql);
        }
    }
}
