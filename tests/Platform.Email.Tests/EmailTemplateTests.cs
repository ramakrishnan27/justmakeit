using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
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
using Platform.Helpers.Validation;
using Platform.Infrastructure.Data;

namespace Platform.Email.Tests;

file static class Docs
{
    public static JsonElement Of(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    public static JsonElement Paragraph(string text) =>
        Of($$"""{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":{{JsonSerializer.Serialize(text)}} }]}]}""");
}

public sealed class EmailRendererTests
{
    private static string Body(string content) => EmailRenderer.ToHtml("Subject", "", Docs.Of($$"""{"type":"doc","content":[{{content}}]}"""));

    [Fact]
    public void ItIsAWholeEmail_WithTheSubjectAsItsTitle_AndThePreviewTextHiddenForTheInbox()
    {
        var html = EmailRenderer.ToHtml("Winter offer", "Only this week", Docs.Paragraph("Hello"));

        Assert.StartsWith("<!DOCTYPE html>", html);
        Assert.Contains("<title>Winter offer</title>", html);
        Assert.Contains("display:none", html);
        Assert.Contains(">Only this week</div>", html);
        Assert.Contains("max-width:600px", html);
        Assert.Contains(">Hello</p>", html);
    }

    [Fact]
    public void WithNoPreviewText_ThereIsNoHiddenLine() =>
        Assert.DoesNotContain("display:none", EmailRenderer.ToHtml("S", "", Docs.Paragraph("x")));

    [Fact]
    public void EveryPieceOfTextIsEncoded_SoNothingTypedBecomesMarkup()
    {
        var hostile = "<script>alert(1)</script> & \"quotes\" 'single' </p>";

        var html = EmailRenderer.ToHtml(hostile, hostile, Docs.Paragraph(hostile));

        Assert.DoesNotContain("<script>", html);
        Assert.DoesNotContain("</script>", html);
        Assert.Contains("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot; &#39;single&#39; &lt;/p&gt;", html);
        // Subject (title), preview text and body: three places.
        Assert.Equal(3, Regex.Matches(html, "&lt;script&gt;").Count);
    }

    [Theory]
    [InlineData("javascript:alert(1)")]
    [InlineData("data:text/html,<b>x</b>")]
    [InlineData("//example.com")]
    [InlineData("/relative")]
    [InlineData("vbscript:x")]
    public void ALinkThatIsNotAWebOrMailAddress_IsJustItsText(string href)
    {
        var html = Body(JsonSerializer.Serialize(new
        {
            type = "paragraph",
            content = new[] { new { type = "text", text = "Click", marks = new[] { new { type = "link", attrs = new { href } } } } }
        }));

        Assert.DoesNotContain("<a ", html);
        Assert.Contains(">Click</p>", html);
    }

    [Fact]
    public void AWebLink_IsWrittenEncoded_AndOpensElsewhere()
    {
        var html = Body("""{"type":"paragraph","content":[{"type":"text","text":"Offer","marks":[{"type":"link","attrs":{"href":"https://example.com/a?x=1&y=\"2"}}]}]}""");

        Assert.Contains("href=\"https://example.com/a?x=1&amp;y=&quot;2\"", html);
        Assert.Contains("rel=\"noopener noreferrer\"", html);
        Assert.Contains("target=\"_blank\"", html);
    }

    [Fact]
    public void EveryPartTheEditorMakes_HasItsOwnElement_AndTheMarksNestProperly()
    {
        var html = Body(
            """
            {"type":"heading","attrs":{"level":1},"content":[{"type":"text","text":"One"}]},
            {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"Three"}]},
            {"type":"paragraph","content":[
              {"type":"text","text":"bold","marks":[{"type":"bold"},{"type":"italic"},{"type":"underline"}]},
              {"type":"hardBreak"},{"type":"text","text":"next"}]},
            {"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"dot"}]}]}]},
            {"type":"orderedList","attrs":{"start":4},"content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"four"}]}]}]},
            {"type":"blockquote","content":[{"type":"paragraph","content":[{"type":"text","text":"quoted"}]}]},
            {"type":"paragraph"}
            """);

        Assert.Matches("<h1 [^>]*>One</h1>", html);
        Assert.Matches("<h3 [^>]*>Three</h3>", html);
        Assert.Contains("<strong><em><u>bold</u></em></strong><br>next", html);
        Assert.Matches("<ul [^>]*><li [^>]*><p style=\"margin:0;\">dot</p></li></ul>", html);
        Assert.Contains("<ol start=\"4\"", html);
        Assert.Matches("<blockquote [^>]*>", html);
        // An empty line stays a line.
        Assert.Contains(">&nbsp;</p>", html);
    }

    [Fact]
    public void AListStartingAtOne_SaysNoStart() =>
        Assert.DoesNotContain("start=", Body("""{"type":"orderedList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"a"}]}]}]}"""));

    [Fact]
    public void APartItDoesNotKnow_IsLeftOut_AndNothingOfItAppears()
    {
        var html = Body("""{"type":"image","attrs":{"src":"https://evil.example/x.png"}},{"type":"codeBlock","content":[{"type":"text","text":"secret"}]}""");

        Assert.DoesNotContain("evil.example", html);
        Assert.DoesNotContain("secret", html);
        Assert.DoesNotContain("<img", html);
    }

    [Fact]
    public void AnAbsurdlyDeepDocument_StopsInsteadOfRecursingWithoutEnd()
    {
        var inner = """{"type":"paragraph","content":[{"type":"text","text":"deep"}]}""";
        for (var i = 0; i < 40; i++)
        {
            inner = $$"""{"type":"blockquote","content":[{{inner}}]}""";
        }

        var options = new JsonDocumentOptions { MaxDepth = 256 };
        using var document = JsonDocument.Parse($$"""{"type":"doc","content":[{{inner}}]}""", options);

        Assert.DoesNotContain("deep", EmailRenderer.ToHtml("S", "", document.RootElement));
    }

    [Fact]
    public void ThereIsNoScript_NoStyleSheet_AndNothingFetched()
    {
        var html = EmailRenderer.ToHtml("S", "P", Docs.Paragraph("x"));

        Assert.DoesNotContain("<script", html);
        Assert.DoesNotContain("<style", html);
        Assert.DoesNotContain("<link", html);
        Assert.DoesNotContain("url(", html);
        Assert.DoesNotContain("<img", html);
    }
}

public sealed class EmailTemplateRulesTests
{
    private static SaveEmailTemplateRequest Request(
        string? name = "Ad one", string? subject = "Winter offer", string? preview = "Only this week", JsonElement? body = null, bool noBody = false) =>
        new() { Name = name, Subject = subject, PreviewText = preview, BodyDoc = noBody ? null : body ?? Docs.Paragraph("Hello") };

    private static (EmailTemplateValues? Values, IReadOnlyDictionary<string, string[]> Errors) Check(SaveEmailTemplateRequest request)
    {
        var errors = new ValidationErrors();
        var values = EmailTemplateRules.Check(request, errors);
        return (values, errors.Any ? errors.ToDictionary() : new Dictionary<string, string[]>());
    }

    [Fact]
    public void AGoodTemplate_IsTrimmed_AndItsTextComesFromTheDocument()
    {
        var (values, errors) = Check(Request(name: "  Ad one ", subject: " Offer ", preview: "  Soon  "));

        Assert.Empty(errors);
        Assert.Equal(("Ad one", "Offer", "Soon", "Hello"), (values!.Name, values.Subject, values.PreviewText, values.BodyText));
        Assert.Contains("\"type\":\"doc\"", values.BodyDoc);
    }

    [Fact]
    public void ThePreviewTextMayBeEmpty() => Assert.Equal(string.Empty, Check(Request(preview: null)).Values!.PreviewText);

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void TheNameIsRequired_AndSoIsTheSubjectWhenThereIsNoNameToUse(string? value)
    {
        Assert.Contains("name", Check(Request(name: value)).Errors.Keys);
        Assert.Contains("subject", Check(Request(name: value, subject: value)).Errors.Keys);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void ABlankSubject_IsTheNameOfTheTemplate(string? value)
    {
        var (values, errors) = Check(Request(name: " Spring sale ", subject: value));

        Assert.Empty(errors);
        Assert.Equal("Spring sale", values!.Subject);
    }

    [Fact]
    public void ASubjectThatWasWritten_IsKept() => Assert.Equal("Offer", Check(Request(name: "Spring sale", subject: "Offer")).Values!.Subject);

    [Theory]
    [InlineData("Offer\r\nBcc: someone@example.com")]
    [InlineData("Offer\nsecond line")]
    [InlineData("Tab\tinside")]
    [InlineData("Nul\0here")]
    public void ASubjectOrPreviewTextCannotHoldControlCharacters_BecauseTheyGoIntoMailHeaders(string value)
    {
        Assert.Equal("Subject must be on one line.", Check(Request(subject: value)).Errors["subject"].Single());
        Assert.Contains("previewText", Check(Request(preview: value)).Errors.Keys);
    }

    [Fact]
    public void TheLimitsAreTheTables()
    {
        Assert.Empty(Check(Request(name: new string('n', 120), subject: new string('s', 200), preview: new string('p', 150))).Errors);
        Assert.Contains("name", Check(Request(name: new string('n', 121))).Errors.Keys);
        Assert.Contains("subject", Check(Request(subject: new string('s', 201))).Errors.Keys);
        Assert.Contains("previewText", Check(Request(preview: new string('p', 151))).Errors.Keys);
    }

    [Fact]
    public void AnEmailNeedsSomeText()
    {
        Assert.Contains("bodyDoc", Check(Request(noBody: true)).Errors.Keys);
        Assert.Contains("bodyDoc", Check(Request(body: Docs.Of("""{"type":"doc","content":[{"type":"paragraph"}]}"""))).Errors.Keys);
        Assert.Contains("bodyDoc", Check(Request(body: Docs.Of("null"))).Errors.Keys);
    }

    [Fact]
    public void ADocumentWithAPartThatIsNotAllowed_IsRefused()
    {
        var (values, errors) = Check(Request(body: Docs.Of("""{"type":"doc","content":[{"type":"image","attrs":{"src":"https://x.example/a.png"}}]}""")));

        Assert.Null(values);
        Assert.Contains("bodyDoc", errors.Keys);
    }

    [Fact]
    public void ACopyIsNamedAfterItsSource_Numbered_AndNeverTooLong()
    {
        Assert.Equal("Copy of Ad one", EmailTemplateRules.CopyName("Ad one", 1));
        Assert.Equal("Copy of Ad one (2)", EmailTemplateRules.CopyName("Ad one", 2));

        var longName = new string('x', 120);
        Assert.Equal(120, EmailTemplateRules.CopyName(longName, 1).Length);
        var numbered = EmailTemplateRules.CopyName(longName, 12);
        Assert.Equal(120, numbered.Length);
        Assert.EndsWith(" (12)", numbered);
    }

    [Fact]
    public void ACopysName_NeverEndsInASpaceOrHalfAnEmoji()
    {
        // The cut falls right after a space.
        var spaced = new string('a', 111) + " " + new string('b', 20);
        Assert.False(EmailTemplateRules.CopyName(spaced, 1).EndsWith(' '));

        // The cut falls between the two halves of an emoji.
        var emoji = new string('a', 111) + "\U0001F600" + new string('b', 20);
        var name = EmailTemplateRules.CopyName(emoji, 1);
        Assert.False(char.IsHighSurrogate(name[^1]));
        Assert.True(name.Length <= 120);
    }

    [Theory]
    [InlineData("ck_email_templates_name", EmailTemplateRules.MaxName)]
    [InlineData("ck_email_templates_subject", EmailTemplateRules.MaxSubject)]
    [InlineData("ck_email_templates_preview_text", EmailTemplateRules.MaxPreviewText)]
    public void TheLimits_MatchTheScript(string constraint, int limit)
    {
        var script = Script();
        var rule = Regex.Match(script, $@"CONSTRAINT {constraint} CHECK \(\s*(?<rule>[^\n]*)").Groups["rule"].Value;

        Assert.Matches($@"(BETWEEN 1 AND {limit}\b|<= {limit}\b)", rule);
    }

    private static string Script()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var path = Path.Combine(directory.FullName, "src", "Platform.Core", "Infrastructure", "Migrations", "019_email_templates.sql");
            if (File.Exists(path))
            {
                return File.ReadAllText(path);
            }
        }

        throw new FileNotFoundException("019_email_templates.sql was not found above " + AppContext.BaseDirectory);
    }
}

public sealed class EmailTemplateServiceTests
{
    private static readonly Guid AgencyId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid UserId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid WorkspaceId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid TemplateId = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private static readonly DateTimeOffset Version = new(2026, 11, 30, 10, 0, 0, TimeSpan.Zero);
    private static readonly CancellationToken Ct = CancellationToken.None;

    private readonly IEmailTemplateRepository _repository = Substitute.For<IEmailTemplateRepository>();
    private readonly IEmailImageRepository _images = NoImages();
    private readonly IEmailLayoutRepository _layouts = Substitute.For<IEmailLayoutRepository>();

    private readonly TenantContext _tenant = new();
    private readonly EmailTemplateService _service;
    private readonly List<(Guid Workspace, Guid Id, EmailTemplateValues Values)> _inserted = [];

    private static IEmailImageRepository NoImages()
    {
        var images = Substitute.For<IEmailImageRepository>();
        images.LoadAsync(default, default, default!, default).ReturnsForAnyArgs([]);
        return images;
    }

    public EmailTemplateServiceTests()
    {
        _service = new EmailTemplateService(_repository, _images, _layouts, _tenant, NullLogger<EmailTemplateService>.Instance);
        SignIn(PermissionKeys.EmailTemplatesView, PermissionKeys.EmailTemplatesManage);

        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _repository.ListAsync(default, default, default, default, default, default).ReturnsForAnyArgs(new EmailTemplatePage([], 0));
        _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs(call => Row(call.ArgAt<Guid>(2)));
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(call =>
        {
            _inserted.Add((call.ArgAt<Guid>(2), call.ArgAt<Guid>(3), call.ArgAt<EmailTemplateValues>(4)));
            return EmailTemplateWriteResult.Saved;
        });
        _repository.UpdateAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(EmailTemplateWriteResult.Saved);
        _repository.DeleteAsync(default, default, default, default).ReturnsForAnyArgs(true);
    }

    private void SignIn(params string[] permissions) => _tenant.Set(AgencyId, UserId, "marketingmanager", permissions);

    private static EmailTemplateRow Row(Guid id) => new()
    {
        Id = id, WorkspaceId = WorkspaceId, Name = "Ad one", Subject = "Winter offer", PreviewText = "Soon",
        BodyDoc = Docs.Paragraph("Hello there").GetRawText(), BodyText = "Hello there", CreatedAt = Version, UpdatedAt = Version
    };

    private static SaveEmailTemplateRequest Save(Guid? workspaceId = null, DateTimeOffset? expected = null) => new()
    {
        WorkspaceId = workspaceId ?? WorkspaceId, Name = "Ad one", Subject = "Winter offer", BodyDoc = Docs.Paragraph("Hello"), ExpectedUpdatedAt = expected
    };

    [Fact]
    public async Task EveryMethod_RefusesACallerWithoutThePermission_BeforeTouchingTheDatabase()
    {
        SignIn();

        await AssertForbidden(() => _service.ListAsync(new EmailTemplateListQuery(), Ct));
        await AssertForbidden(() => _service.GetAsync(TemplateId, Ct));
        await AssertForbidden(() => _service.PreviewAsync(TemplateId, Ct));
        await AssertForbidden(() => _service.CreateAsync(Save(), Ct));
        await AssertForbidden(() => _service.UpdateAsync(TemplateId, Save(expected: Version), Ct));
        await AssertForbidden(() => _service.DuplicateAsync(TemplateId, Ct));
        await AssertForbidden(() => _service.DeleteAsync(TemplateId, Ct));

        Assert.Empty(_repository.ReceivedCalls());
    }

    [Fact]
    public async Task APersonWhoMayOnlyView_CanReadAndPreview_ButChangeNothing()
    {
        SignIn(PermissionKeys.EmailTemplatesView);

        await _service.ListAsync(new EmailTemplateListQuery(), Ct);
        await _service.GetAsync(TemplateId, Ct);
        await _service.PreviewAsync(TemplateId, Ct);

        await AssertForbidden(() => _service.CreateAsync(Save(), Ct));
        await AssertForbidden(() => _service.UpdateAsync(TemplateId, Save(expected: Version), Ct));
        await AssertForbidden(() => _service.DuplicateAsync(TemplateId, Ct));
        await AssertForbidden(() => _service.DeleteAsync(TemplateId, Ct));
        await _repository.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default);
        await _repository.DidNotReceiveWithAnyArgs().DeleteAsync(default, default, default, default);
    }

    private static async Task AssertForbidden(Func<Task> call) =>
        Assert.Equal("insufficient_permission", (await Assert.ThrowsAsync<ForbiddenException>(call)).Code);

    [Fact]
    public async Task List_PagesTheTemplates_AndSaysWhetherEmailIsEnabled()
    {
        var rows = new[] { new EmailTemplateListRow { Id = TemplateId, WorkspaceId = WorkspaceId, Name = "Ad one", Subject = "S", Excerpt = "Hello" } };
        _repository.ListAsync(default, default, default, default, default, default).ReturnsForAnyArgs(new EmailTemplatePage(rows, 49));
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        var page = await _service.ListAsync(new EmailTemplateListQuery(WorkspaceId, Page: 3, PageSize: 24), Ct);

        Assert.Equal((3, 24, 49, 3, false), (page.Page, page.PageSize, page.TotalCount, page.TotalPages, page.EmailEnabled));
        Assert.Equal("Hello", page.Items.Single().Excerpt);
        await _repository.Received(1).ListAsync(AgencyId, UserId, WorkspaceId, 24, 48, Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData(0, 24)]
    [InlineData(1, 0)]
    [InlineData(1, 101)]
    public async Task List_RefusesAPageThatMakesNoSense(int page, int pageSize) =>
        await Assert.ThrowsAsync<BadRequestException>(() => _service.ListAsync(new EmailTemplateListQuery(Page: page, PageSize: pageSize), Ct));

    [Fact]
    public async Task List_OfAProductThatIsNotTheirs_IsNotFound()
    {
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);

        var failure = await Assert.ThrowsAsync<NotFoundException>(() => _service.ListAsync(new EmailTemplateListQuery(WorkspaceId), Ct));

        Assert.Equal("workspace_not_found", failure.Code);
    }

    [Fact]
    public async Task Create_StoresWhatWasChecked_InTheChosenProduct()
    {
        var response = await _service.CreateAsync(Save(), Ct);

        var saved = Assert.Single(_inserted);
        Assert.Equal(WorkspaceId, saved.Workspace);
        Assert.Equal(("Ad one", "Winter offer", "Hello"), (saved.Values.Name, saved.Values.Subject, saved.Values.BodyText));
        Assert.Equal(saved.Id, response.Id);
    }

    [Fact]
    public async Task Create_ReportsEveryFieldAtOnce_AndStoresNothing()
    {
        var failure = await Assert.ThrowsAsync<BadRequestException>(() => _service.CreateAsync(new SaveEmailTemplateRequest(), Ct));

        Assert.Equal(["bodyDoc", "name", "subject", "workspaceId"], failure.Errors!.Keys.Order());
        Assert.Empty(_inserted);
    }

    [Fact]
    public async Task AddingAndChanging_NeedEmailEnabled_AndReadingAndDeletingDoNot()
    {
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        Assert.Equal("platform_not_enabled", (await Assert.ThrowsAsync<ConflictException>(() => _service.CreateAsync(Save(), Ct))).Code);
        Assert.Equal("platform_not_enabled", (await Assert.ThrowsAsync<ConflictException>(() => _service.UpdateAsync(TemplateId, Save(expected: Version), Ct))).Code);
        Assert.Equal("platform_not_enabled", (await Assert.ThrowsAsync<ConflictException>(() => _service.DuplicateAsync(TemplateId, Ct))).Code);
        Assert.Empty(_inserted);

        await _service.GetAsync(TemplateId, Ct);
        await _service.PreviewAsync(TemplateId, Ct);
        await _service.DeleteAsync(TemplateId, Ct);
    }

    [Theory]
    [InlineData(EmailTemplateWriteResult.WorkspaceNotFound, typeof(NotFoundException), "workspace_not_found")]
    [InlineData(EmailTemplateWriteResult.NameTaken, typeof(ConflictException), "email_template_exists")]
    public async Task Create_TurnsWhatTheDatabaseSaidIntoAnAnswer(EmailTemplateWriteResult result, Type exception, string code)
    {
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(result);

        var failure = (AppException)await Assert.ThrowsAsync(exception, () => _service.CreateAsync(Save(), Ct));

        Assert.Equal(code, failure.Code);
    }

    [Fact]
    public async Task Update_NeedsTheVersionThePageLoaded()
    {
        var failure = await Assert.ThrowsAsync<BadRequestException>(() => _service.UpdateAsync(TemplateId, Save(), Ct));

        Assert.Contains("expectedUpdatedAt", failure.Errors!.Keys);
        await _repository.DidNotReceiveWithAnyArgs().UpdateAsync(default, default, default, default!, default, default);
    }

    [Fact]
    public async Task Update_WritesAgainstThatVersion()
    {
        await _service.UpdateAsync(TemplateId, Save(expected: Version), Ct);

        await _repository.Received(1).UpdateAsync(AgencyId, UserId, TemplateId, Arg.Is<EmailTemplateValues>(v => v.Subject == "Winter offer"), Version, Arg.Any<CancellationToken>());
    }

    [Theory]
    [InlineData(EmailTemplateWriteResult.Changed, typeof(ConflictException), "email_template_changed")]
    [InlineData(EmailTemplateWriteResult.NameTaken, typeof(ConflictException), "email_template_exists")]
    [InlineData(EmailTemplateWriteResult.NotFound, typeof(NotFoundException), "email_template_not_found")]
    public async Task Update_TurnsWhatTheDatabaseSaidIntoAnAnswer(EmailTemplateWriteResult result, Type exception, string code)
    {
        _repository.UpdateAsync(default, default, default, default!, default, default).ReturnsForAnyArgs(result);

        var failure = (AppException)await Assert.ThrowsAsync(exception, () => _service.UpdateAsync(TemplateId, Save(expected: Version), Ct));

        Assert.Equal(code, failure.Code);
    }

    [Fact]
    public async Task ATemplateThatIsNotThere_IsNotFound_Everywhere()
    {
        _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs((EmailTemplateRow?)null);
        _repository.DeleteAsync(default, default, default, default).ReturnsForAnyArgs(false);

        foreach (var call in new Func<Task>[]
                 {
                     () => _service.GetAsync(TemplateId, Ct), () => _service.PreviewAsync(TemplateId, Ct),
                     () => _service.UpdateAsync(TemplateId, Save(expected: Version), Ct), () => _service.DuplicateAsync(TemplateId, Ct),
                     () => _service.DeleteAsync(TemplateId, Ct)
                 })
        {
            Assert.Equal("email_template_not_found", (await Assert.ThrowsAsync<NotFoundException>(call)).Code);
        }
    }

    [Fact]
    public async Task Duplicate_CopiesTheContentIntoTheSameProduct_UnderTheFirstFreeName()
    {
        var results = new Queue<EmailTemplateWriteResult>([EmailTemplateWriteResult.NameTaken, EmailTemplateWriteResult.Saved]);
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(call =>
        {
            _inserted.Add((call.ArgAt<Guid>(2), call.ArgAt<Guid>(3), call.ArgAt<EmailTemplateValues>(4)));
            return results.Dequeue();
        });
        _inserted.Clear(); // configuring a substitute calls the old behaviour once, with nothing

        await _service.DuplicateAsync(TemplateId, Ct);

        Assert.Equal(["Copy of Ad one", "Copy of Ad one (2)"], _inserted.Select(i => i.Values.Name));
        Assert.All(_inserted, i =>
        {
            Assert.Equal(WorkspaceId, i.Workspace);
            Assert.Equal(("Winter offer", "Soon", "Hello there"), (i.Values.Subject, i.Values.PreviewText, i.Values.BodyText));
        });
        Assert.NotEqual(TemplateId, _inserted[1].Id);
    }

    [Fact]
    public async Task Duplicate_GivesUpAfterManyTakenNames()
    {
        _repository.InsertAsync(default, default, default, default, default!, default).ReturnsForAnyArgs(EmailTemplateWriteResult.NameTaken);

        var failure = await Assert.ThrowsAsync<ConflictException>(() => _service.DuplicateAsync(TemplateId, Ct));

        Assert.Equal("email_template_exists", failure.Code);
        await _repository.ReceivedWithAnyArgs(EmailTemplateService.MaxCopyNames).InsertAsync(default, default, default, default, default!, default);
    }

    [Fact]
    public async Task Preview_IsTheRenderedEmail_OfTheSavedTemplate()
    {
        var html = await _service.PreviewAsync(TemplateId, Ct);

        Assert.Contains("<title>Winter offer</title>", html);
        Assert.Contains(">Hello there</p>", html);
    }

    [Fact]
    public async Task NothingWrittenInATemplate_IsLogged()
    {
        var logger = new CapturingLogger();
        var service = new EmailTemplateService(_repository, _images, _layouts, _tenant, logger);

        await service.CreateAsync(new SaveEmailTemplateRequest
        {
            WorkspaceId = WorkspaceId, Name = "SECRET-NAME", Subject = "SECRET-SUBJECT", PreviewText = "SECRET-PREVIEW", BodyDoc = Docs.Paragraph("SECRET-BODY")
        }, Ct);
        await service.UpdateAsync(TemplateId, new SaveEmailTemplateRequest
        {
            Name = "SECRET-NAME", Subject = "SECRET-SUBJECT", BodyDoc = Docs.Paragraph("SECRET-BODY"), ExpectedUpdatedAt = Version
        }, Ct);
        await service.DuplicateAsync(TemplateId, Ct);
        await service.DeleteAsync(TemplateId, Ct);

        Assert.NotEmpty(logger.Lines);
        Assert.DoesNotContain(logger.Lines, line => line.Contains("SECRET", StringComparison.Ordinal));
        Assert.DoesNotContain(logger.Lines, line => line.Contains("Winter offer", StringComparison.Ordinal));
    }

    private sealed class CapturingLogger : ILogger<EmailTemplateService>
    {
        public List<string> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add(formatter(state, exception));
    }
}

public sealed class EmailTemplateControllerTests
{
    private static MethodInfo[] Actions() =>
        [.. typeof(EmailTemplatesController)
            .GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(method => method.GetCustomAttributes().OfType<HttpMethodAttribute>().Any())];

    [Fact]
    public void ReadingNeedsView_AndChangingNeedsManage_AndNothingIsCached()
    {
        var expected = new Dictionary<string, string>
        {
            ["GET "] = PermissionKeys.EmailTemplatesView,
            ["GET {id:guid}"] = PermissionKeys.EmailTemplatesView,
            ["GET {id:guid}/layout"] = PermissionKeys.EmailTemplatesView,
            ["PUT {id:guid}/layout"] = PermissionKeys.EmailTemplatesManage,
            ["GET {id:guid}/preview"] = PermissionKeys.EmailTemplatesView,
            ["POST "] = PermissionKeys.EmailTemplatesManage,
            ["PUT {id:guid}"] = PermissionKeys.EmailTemplatesManage,
            ["POST {id:guid}/duplicate"] = PermissionKeys.EmailTemplatesManage,
            ["DELETE {id:guid}"] = PermissionKeys.EmailTemplatesManage
        };

        var actual = Actions().ToDictionary(
            action =>
            {
                var http = action.GetCustomAttributes().OfType<HttpMethodAttribute>().Single();
                return $"{http.HttpMethods.Single()} {http.Template}";
            },
            action =>
            {
                Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>());
                Assert.True(action.GetCustomAttribute<ResponseCacheAttribute>()!.NoStore);
                return action.GetCustomAttributes<AuthorizeAttribute>().Single().Policy!.Replace(PolicyNames.PermissionPrefix, string.Empty);
            });

        Assert.Equal(expected.OrderBy(p => p.Key), actual.OrderBy(p => p.Key));
        Assert.Equal("v1/email/templates", typeof(EmailTemplatesController).GetCustomAttribute<RouteAttribute>()!.Template);
    }

    [Fact]
    public async Task ThePreview_IsAnInertPage_ThatCanLoadAndRunNothing()
    {
        var templates = Substitute.For<IEmailTemplateService>();
        templates.PreviewAsync(default, default).ReturnsForAnyArgs("<!DOCTYPE html><p>hi</p>");
        var controller = new EmailTemplatesController(templates, Substitute.For<IEmailLayoutService>()) { ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext() } };

        var result = Assert.IsType<ContentResult>(await controller.Preview(Guid.NewGuid(), CancellationToken.None));

        Assert.Equal("text/html; charset=utf-8", result.ContentType);
        Assert.Equal("<!DOCTYPE html><p>hi</p>", result.Content);
        var headers = controller.Response.Headers;
        var policy = headers.ContentSecurityPolicy.ToString();
        Assert.Contains("default-src 'none'", policy);
        Assert.Contains("sandbox", policy);
        Assert.Contains("frame-ancestors 'self'", policy);
        Assert.DoesNotContain("script-src", policy);
        Assert.DoesNotContain("allow-", policy);
        Assert.Equal("nosniff", headers.XContentTypeOptions.ToString());
        Assert.Equal("no-referrer", headers["Referrer-Policy"].ToString());
    }

    [Fact]
    public void TheModule_RegistersWhatTheTemplateControllerNeeds()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.AddSingleton(Substitute.For<IDbConnectionFactory>());
        services.AddScoped<ITenantContext, TenantContext>();
        services.AddEmailChannel();
        using var provider = services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true });
        using var scope = provider.CreateScope();

        Assert.NotNull(scope.ServiceProvider.GetRequiredService<IEmailTemplateService>());
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<IEmailTemplateRepository>());
    }
}
