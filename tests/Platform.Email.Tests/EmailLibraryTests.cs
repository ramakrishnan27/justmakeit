using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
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

namespace Platform.Email.Tests;

/// <summary>The library of ready-made designs: the rules, the copy of a design's pictures, and the endpoints.</summary>
public sealed class EmailLibraryTests
{
    private static readonly Guid AgencyId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid UserId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid WorkspaceId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid DesignId = Guid.Parse("55555555-5555-5555-5555-555555555555");
    private static readonly Guid PictureA = Guid.Parse("a1111111-1111-1111-1111-111111111111");
    private static readonly Guid PictureB = Guid.Parse("b2222222-2222-2222-2222-222222222222");
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private static readonly DateTimeOffset Version = new(2026, 12, 9, 10, 0, 0, TimeSpan.Zero);

    private static JsonElement Doc(params string[] blocks)
    {
        using var document = JsonDocument.Parse("{\"type\":\"doc\",\"content\":[" + string.Join(",", blocks) + "]}");
        return document.RootElement.Clone();
    }

    private static string Text(string text) =>
        "{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"" + text + "\"}]}";

    private static string Picture(Guid id) =>
        "{\"type\":\"emailImage\",\"attrs\":{\"imageId\":\"" + id + "\",\"alt\":\"A door\",\"size\":\"small\"}}";

    private static SaveLibraryTemplateRequest Request(
        string? name = "Welcome", string? description = "A friendly hello", string? subject = "Hello", string? preview = "Hi there",
        JsonElement? body = null, DateTimeOffset? expected = null) =>
        new() { Name = name, Description = description, Subject = subject, PreviewText = preview, BodyDoc = body ?? Doc(Text("Hello")), ExpectedUpdatedAt = expected };

    // --- The rules -------------------------------------------------------------------------------------------------------

    [Fact]
    public void ADesignWithEveryFieldRight_IsAccepted()
    {
        var errors = new ValidationErrors();

        var values = EmailLibraryRules.Check(Request(), errors);

        Assert.False(errors.Any);
        Assert.Equal(("Welcome", "A friendly hello", "Hello", "Hi there"), (values!.Name, values.Description, values.Subject, values.PreviewText));
        Assert.Equal("Hello", values.BodyText);
    }

    [Fact]
    public void TheDescriptionAndThePreviewTextMayBeEmpty()
    {
        var errors = new ValidationErrors();

        var values = EmailLibraryRules.Check(Request(description: null, preview: "  "), errors);

        Assert.False(errors.Any);
        Assert.Equal(string.Empty, values!.Description);
        Assert.Equal(string.Empty, values.PreviewText);
    }

    [Theory]
    [InlineData(null, "name")]
    [InlineData("   ", "name")]
    [InlineData("line\nbreak", "name")]
    public void ANameIsRequiredAndOneLine(string? name, string field) =>
        Assert.Contains(field, Check(Request(name: name)).Keys);

    [Fact]
    public void EveryTextHasItsLongestLength()
    {
        Assert.Contains("name", Check(Request(name: new string('a', EmailLibraryRules.MaxName + 1))).Keys);
        Assert.Contains("description", Check(Request(description: new string('a', EmailLibraryRules.MaxDescription + 1))).Keys);
        Assert.Contains("subject", Check(Request(subject: new string('a', EmailLibraryRules.MaxSubject + 1))).Keys);
        Assert.Contains("previewText", Check(Request(preview: new string('a', EmailLibraryRules.MaxPreviewText + 1))).Keys);
        Assert.Empty(Check(Request(
            name: new string('a', EmailLibraryRules.MaxName), description: new string('a', EmailLibraryRules.MaxDescription),
            subject: new string('a', EmailLibraryRules.MaxSubject), preview: new string('a', EmailLibraryRules.MaxPreviewText))));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void ADesignDrawnOnTheCanvasHasNoSubject_SoItsSubjectIsItsName(string? subject)
    {
        var errors = new ValidationErrors();

        var values = EmailLibraryRules.Check(Request(name: "Spring sale", subject: subject, preview: null), errors);

        Assert.False(errors.Any);
        Assert.Equal("Spring sale", values!.Subject);
        Assert.Equal(string.Empty, values.PreviewText);
    }

    [Fact]
    public void ASubjectThatWasGiven_IsKept()
    {
        var errors = new ValidationErrors();

        var values = EmailLibraryRules.Check(Request(name: "Spring sale", subject: " Big news "), errors);

        Assert.Equal("Big news", values!.Subject);
    }

    [Fact]
    public void ASubjectThatIsTooLong_IsRefused_ButANameAsLongAsAnyNameIsNotRefusedAsASubject()
    {
        // the name may be 120 characters and a subject 200, so a name can always stand in for the subject
        Assert.True(EmailLibraryRules.MaxName <= EmailLibraryRules.MaxSubject);
        Assert.Empty(Check(Request(name: new string('a', EmailLibraryRules.MaxName), subject: null)));
    }

    [Fact]
    public void ASubjectAndAPreviewTextCannotCarryALineBreak_BecauseTheyGoIntoHeaders()
    {
        Assert.Contains("subject", Check(Request(subject: "Hello\r\nBcc: someone@example.com")).Keys);
        Assert.Contains("previewText", Check(Request(preview: "one\ntwo")).Keys);
        Assert.Contains("description", Check(Request(description: "one\ntwo")).Keys);
    }

    [Fact]
    public void TheMessageIsRequired_AndMustBeAValidEmailDocument()
    {
        Assert.Contains("bodyDoc", Check(new SaveLibraryTemplateRequest { Name = "n", Subject = "s", BodyDoc = null }).Keys);
        Assert.Contains("bodyDoc", Check(Request(body: Doc("{\"type\":\"paragraph\"}"))).Keys);
        Assert.Contains("bodyDoc", Check(Request(body: Doc("{\"type\":\"script\"}"))).Keys);
        // The email profile: a button and a picture are allowed.
        Assert.Empty(Check(Request(body: Doc(Text("Hi"), Picture(PictureA), "{\"type\":\"emailButton\",\"attrs\":{\"label\":\"Go\",\"href\":\"https://example.com\"}}"))));
    }

    [Fact]
    public void ADesignHoldsAtMostFivePictures()
    {
        Assert.Empty(Check(Request(body: Doc(Enumerable.Repeat(Picture(PictureA), 5).Append(Text("x")).ToArray()))));
        Assert.Contains("bodyDoc", Check(Request(body: Doc(Enumerable.Repeat(Picture(PictureA), 6).Append(Text("x")).ToArray()))).Keys);
    }

    private static IReadOnlyDictionary<string, string[]> Check(SaveLibraryTemplateRequest request)
    {
        var errors = new ValidationErrors();
        EmailLibraryRules.Check(request, errors);
        return errors.Any ? errors.ToDictionary() : new Dictionary<string, string[]>();
    }

    [Fact]
    public void TheLimitsAreTheOnesTheTableEnforces_ReadFromTheMigration()
    {
        var sql = Migration();

        Assert.Contains($"char_length(name) BETWEEN 1 AND {EmailLibraryRules.MaxName}", sql);
        Assert.Contains($"char_length(description) <= {EmailLibraryRules.MaxDescription}", sql);
        Assert.Contains($"char_length(subject) BETWEEN 1 AND {EmailLibraryRules.MaxSubject}", sql);
        Assert.Contains($"char_length(preview_text) <= {EmailLibraryRules.MaxPreviewText}", sql);
        Assert.Contains($"byte_size BETWEEN 1 AND {EmailImageRules.MaxBytes}", sql);
        Assert.Contains("'image/png', 'image/jpeg', 'image/gif'", sql);
    }

    private static string Migration()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var folder = Path.Combine(directory.FullName, "src", "Platform.Core", "Infrastructure", "Migrations");
            if (File.Exists(Path.Combine(folder, "025_email_library.sql")))
            {
                // The library's tables and functions are in 025; the canvas layouts of the designs are in 026.
                return File.ReadAllText(Path.Combine(folder, "025_email_library.sql")) + "\n" + File.ReadAllText(Path.Combine(folder, "026_email_library_layouts.sql"));
            }
        }

        throw new FileNotFoundException("025_email_library.sql was not found above " + AppContext.BaseDirectory);
    }

    [Fact]
    public void EveryFunctionTheRepositoryCalls_ExistsInTheMigration_AndOnlyTheMemberOnesAreForMembers()
    {
        var sql = Migration();
        var repository = File.ReadAllText(Path.Combine(
            Path.GetDirectoryName(Migration_Path())!, "..", "..", "..", "Platform.Email", "Repositories", "EmailLibraryRepository.cs"));
        var called = Regex.Matches(repository, @"\b((?:site_admin|member)_email_library_\w+)\(").Select(m => m.Groups[1].Value).Distinct().ToList();

        Assert.NotEmpty(called);
        foreach (var function in called)
        {
            Assert.Contains($"FUNCTION {function}(", sql);
            Assert.Contains($"GRANT EXECUTE ON FUNCTION {function}(", sql);
        }

        // The internal check is never granted to the application role.
        Assert.DoesNotContain("GRANT EXECUTE ON FUNCTION email_library_caller_allowed", sql);
    }

    private static string Migration_Path()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var path = Path.Combine(directory.FullName, "src", "Platform.Core", "Infrastructure", "Migrations", "025_email_library.sql");
            if (File.Exists(path))
            {
                return path;
            }
        }

        throw new FileNotFoundException("025_email_library.sql");
    }

    // --- Remap -----------------------------------------------------------------------------------------------------------

    [Fact]
    public void Remap_ReplacesEachPicturesId_AndLeavesTheRestAlone()
    {
        var newA = Guid.NewGuid();
        var newB = Guid.NewGuid();
        var body = Doc(Text("Hello"), Picture(PictureA), Picture(PictureB), Picture(PictureA)).GetRawText();

        var remapped = EmailImageRules.Remap(body, new Dictionary<Guid, Guid> { [PictureA] = newA, [PictureB] = newB });

        using var document = JsonDocument.Parse(remapped);
        Assert.Equal([newA, newB], EmailImageRules.References(document.RootElement));
        Assert.DoesNotContain(PictureA.ToString(), remapped);
        Assert.Contains("A door", remapped);
        Assert.Contains("\"size\":\"small\"", remapped);
        Assert.Contains("Hello", remapped);
    }

    [Fact]
    public void Remap_LeavesAnIdItDoesNotKnow_AndIsTheSameTextWithNothingToDo()
    {
        var body = Doc(Picture(PictureA)).GetRawText();

        Assert.Same(body, EmailImageRules.Remap(body, new Dictionary<Guid, Guid>()));
        Assert.Contains(PictureA.ToString(), EmailImageRules.Remap(body, new Dictionary<Guid, Guid> { [PictureB] = Guid.NewGuid() }));
    }

    [Fact]
    public void Remap_OnlyTouchesPictures_NotTextThatLooksLikeAnId()
    {
        var body = Doc(Text(PictureA.ToString()), Picture(PictureA)).GetRawText();
        var newA = Guid.NewGuid();

        var remapped = EmailImageRules.Remap(body, new Dictionary<Guid, Guid> { [PictureA] = newA });

        using var document = JsonDocument.Parse(remapped);
        Assert.Contains(PictureA.ToString(), document.RootElement.GetProperty("content")[0].GetRawText());
        Assert.Equal([newA], EmailImageRules.References(document.RootElement));
    }

    // --- The Site admin's service ----------------------------------------------------------------------------------------

    private readonly IEmailLibraryRepository _library = Substitute.For<IEmailLibraryRepository>();
    private readonly IEmailImageRepository _images = Substitute.For<IEmailImageRepository>();
    private readonly TenantContext _tenant = new();

    private EmailLibraryAdminService Admin()
    {
        _tenant.Set(null, UserId, "siteadmin");
        return new EmailLibraryAdminService(_library, _tenant, NullLogger<EmailLibraryAdminService>.Instance);
    }

    private static EmailLibraryRow Row(string body) => new()
    {
        Id = DesignId, Name = "Welcome", Description = "d", Subject = "Hello", PreviewText = "p", BodyDoc = body, BodyText = "Hello",
        IsPublished = true, CreatedAt = Version, UpdatedAt = Version
    };

    [Fact]
    public async Task AnAddedDesign_IsStoredPublishedByDefault_AndReadBack()
    {
        var service = Admin();
        _library.CreateAsync(default, default!, default, default).ReturnsForAnyArgs(DesignId);
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Text("Hello")).GetRawText()));

        var created = await service.CreateAsync(Request(), default);

        Assert.Equal(DesignId, created.Id);
        await _library.Received(1).CreateAsync(UserId, Arg.Is<EmailLibraryValues>(v => v.Name == "Welcome" && v.BodyText == "Hello"), true, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ADesignMayBeAddedHidden()
    {
        var service = Admin();
        _library.CreateAsync(default, default!, default, default).ReturnsForAnyArgs(DesignId);
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Text("Hello")).GetRawText()));

        await service.CreateAsync(new SaveLibraryTemplateRequest { Name = "n", Subject = "s", BodyDoc = Doc(Text("x")), IsPublished = false }, default);

        await _library.Received(1).CreateAsync(UserId, Arg.Any<EmailLibraryValues>(), false, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ANameThatIsTaken_Is409()
    {
        var service = Admin();
        _library.CreateAsync(default, default!, default, default).ReturnsForAnyArgs((Guid?)null);

        var failure = await Assert.ThrowsAsync<ConflictException>(() => service.CreateAsync(Request(), default));

        Assert.Equal("library_template_exists", failure.Code);
    }

    [Fact]
    public async Task ABadDesign_IsRefusedBeforeAnythingIsStored()
    {
        var service = Admin();

        await Assert.ThrowsAsync<BadRequestException>(() => service.CreateAsync(Request(name: null), default));

        await _library.DidNotReceiveWithAnyArgs().CreateAsync(default, default!, default, default);
    }

    [Fact]
    public async Task ADesignMayOnlyUseThePicturesTheLibraryHolds()
    {
        var service = Admin();
        _library.ExistingImagesAsync(default, default!, default).ReturnsForAnyArgs([PictureA]);

        var failure = await Assert.ThrowsAsync<BadRequestException>(
            () => service.CreateAsync(Request(body: Doc(Picture(PictureA), Picture(PictureB))), default));

        Assert.Contains("bodyDoc", failure.Errors!.Keys);
        await _library.DidNotReceiveWithAnyArgs().CreateAsync(default, default!, default, default);
    }

    [Theory]
    [InlineData(EmailLibraryWriteResult.Changed, "library_template_changed")]
    [InlineData(EmailLibraryWriteResult.NameTaken, "library_template_exists")]
    [InlineData(EmailLibraryWriteResult.NotFound, "library_template_not_found")]
    public async Task AnEditThatCannotBeSaved_SaysWhy(EmailLibraryWriteResult result, string code)
    {
        var service = Admin();
        _library.UpdateAsync(default, default, default!, default, default).ReturnsForAnyArgs(result);

        var failure = await Assert.ThrowsAnyAsync<AppException>(() => service.UpdateAsync(DesignId, Request(expected: Version), default));

        Assert.Equal(code, failure.Code);
    }

    [Fact]
    public async Task AnEditNeedsTheVersionThatWasLoaded()
    {
        var service = Admin();

        var failure = await Assert.ThrowsAsync<BadRequestException>(() => service.UpdateAsync(DesignId, Request(expected: null), default));

        Assert.Contains("expectedUpdatedAt", failure.Errors!.Keys);
        await _library.DidNotReceiveWithAnyArgs().UpdateAsync(default, default, default!, default, default);
    }

    [Fact]
    public async Task AnEditThatIsSaved_IsReadBack()
    {
        var service = Admin();
        _library.UpdateAsync(default, default, default!, default, default).ReturnsForAnyArgs(EmailLibraryWriteResult.Saved);
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Text("Hello")).GetRawText()));

        Assert.Equal("Welcome", (await service.UpdateAsync(DesignId, Request(expected: Version), default)).Name);
        await _library.Received(1).UpdateAsync(UserId, DesignId, Arg.Any<EmailLibraryValues>(), Version, Arg.Any<CancellationToken>());
    }

    // --- The canvas layout of a design -----------------------------------------------------------------------------------

    private static SaveLibraryLayoutRequest LayoutOf(string json)
    {
        using var document = JsonDocument.Parse(json);
        return new SaveLibraryLayoutRequest { Layout = document.RootElement.Clone() };
    }

    [Fact]
    public async Task ALayoutIsKeptAsItWasSent_ForTheDesignThatIsThere()
    {
        var service = Admin();
        _library.SetLayoutAsync(default, default, default!, default).ReturnsForAnyArgs(true);

        await service.SaveLayoutAsync(DesignId, LayoutOf("{\"frame\":{\"width\":1104,\"height\":1500},\"objects\":[]}"), default);

        await _library.Received(1).SetLayoutAsync(UserId, DesignId, "{\"frame\":{\"width\":1104,\"height\":1500},\"objects\":[]}", Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ALayoutForADesignThatIsNotThere_Is404()
    {
        var service = Admin();
        _library.SetLayoutAsync(default, default, default!, default).ReturnsForAnyArgs(false);

        var failure = await Assert.ThrowsAsync<NotFoundException>(() => service.SaveLayoutAsync(DesignId, LayoutOf("{}"), default));

        Assert.Equal("library_template_not_found", failure.Code);
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("\"text\"")]
    [InlineData("3")]
    [InlineData("null")]
    public async Task ALayoutThatIsNotAnObject_IsRefused_AndNothingIsStored(string json)
    {
        var service = Admin();

        var failure = await Assert.ThrowsAsync<BadRequestException>(() => service.SaveLayoutAsync(DesignId, LayoutOf(json), default));

        Assert.Contains("layout", failure.Errors!.Keys);
        await _library.DidNotReceiveWithAnyArgs().SetLayoutAsync(default, default, default!, default);
    }

    [Fact]
    public async Task ANoLayoutAtAll_IsRefused()
    {
        var service = Admin();

        var failure = await Assert.ThrowsAsync<BadRequestException>(() => service.SaveLayoutAsync(DesignId, new SaveLibraryLayoutRequest(), default));

        Assert.Contains("layout", failure.Errors!.Keys);
    }

    [Fact]
    public async Task ALayoutIsLimitedInBytes_NotCharacters_SoTextInAnyScriptCannotOverrunTheTable()
    {
        var service = Admin();
        _library.SetLayoutAsync(default, default, default!, default).ReturnsForAnyArgs(true);
        var atTheLimit = "{\"t\":\"" + new string('a', EmailLibraryRules.MaxLayoutBytes - 8) + "\"}";
        // 400,000 characters of two bytes each is under the limit in characters and over it in bytes
        var twoByte = "{\"t\":\"" + new string('\u00e9', EmailLibraryRules.MaxLayoutBytes / 2 + 10) + "\"}";

        await service.SaveLayoutAsync(DesignId, LayoutOf(atTheLimit), default);
        var failure = await Assert.ThrowsAsync<BadRequestException>(() => service.SaveLayoutAsync(DesignId, LayoutOf(twoByte), default));

        Assert.Contains("layout", failure.Errors!.Keys);
        Assert.True(twoByte.Length < EmailLibraryRules.MaxLayoutBytes);
        await _library.Received(1).SetLayoutAsync(UserId, DesignId, Arg.Any<string>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public void TheLayoutLimitLeavesRoomForTheSpacingPostgreSqlAdds_ReadFromTheMigration()
    {
        // jsonb writes its text with a space after each colon and comma, about a tenth more; the table allows 1 MiB of that text
        Assert.True(EmailLibraryRules.MaxLayoutBytes * 1.15 < 1_048_576);
        Assert.Contains("octet_length(layout_doc::text) <= 1048576", Migration());
        Assert.Contains("REVOKE ALL ON email_library_layouts FROM app_user", Migration());
    }

    [Fact]
    public async Task ADesignThatWasNeverDrawn_HasNoLayout_AndOneThatIsMissingIs404()
    {
        var service = Admin();
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Text("Hello")).GetRawText()));
        _library.GetLayoutAsync(default, default, default).ReturnsForAnyArgs((string?)null);

        Assert.Null((await service.GetLayoutAsync(DesignId, default)).Layout);

        _library.GetAsync(default, default, default).ReturnsForAnyArgs((EmailLibraryRow?)null);
        await Assert.ThrowsAsync<NotFoundException>(() => service.GetLayoutAsync(DesignId, default));
    }

    [Fact]
    public async Task ALayoutIsHandedBackAsJson_NotAsAString()
    {
        var service = Admin();
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Text("Hello")).GetRawText()));
        _library.GetLayoutAsync(default, default, default).ReturnsForAnyArgs("{\"objects\":[1,2]}");

        var answer = await service.GetLayoutAsync(DesignId, default);

        Assert.Equal(JsonValueKind.Object, answer.Layout!.Value.ValueKind);
        Assert.Equal(2, answer.Layout.Value.GetProperty("objects").GetArrayLength());
    }

    [Fact]
    public async Task NothingOfALayoutIsLogged()
    {
        var logger = new AdminTextLogger();
        _tenant.Set(null, UserId, "siteadmin");
        _library.SetLayoutAsync(default, default, default!, default).ReturnsForAnyArgs(true);
        var service = new EmailLibraryAdminService(_library, _tenant, logger);

        await service.SaveLayoutAsync(DesignId, LayoutOf("{\"objects\":[{\"text\":\"SECRET-WORDS\"}]}"), default);

        Assert.DoesNotContain("SECRET", logger.Text);
        Assert.Contains(DesignId.ToString(), logger.Text);
    }

    private sealed class AdminTextLogger : Microsoft.Extensions.Logging.ILogger<EmailLibraryAdminService>
    {
        public string Text { get; private set; } = string.Empty;

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel logLevel) => true;

        public void Log<TState>(
            Microsoft.Extensions.Logging.LogLevel logLevel, Microsoft.Extensions.Logging.EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) => Text += formatter(state, exception) + "\n";
    }

    [Fact]
    public async Task PublishingAndDeleting_AreRefusedForADesignThatIsNotThere()
    {
        var service = Admin();
        _library.SetPublishedAsync(default, default, default, default).ReturnsForAnyArgs(false);
        _library.DeleteAsync(default, default, default).ReturnsForAnyArgs(false);

        Assert.Equal("library_template_not_found", (await Assert.ThrowsAsync<NotFoundException>(() => service.SetPublishedAsync(DesignId, true, default))).Code);
        Assert.Equal("library_template_not_found", (await Assert.ThrowsAsync<NotFoundException>(() => service.DeleteAsync(DesignId, default))).Code);
    }

    [Fact]
    public async Task APictureIsKeptWithTheTypeFoundInIt_AndAnythingElseIsRefused()
    {
        var service = Admin();
        _library.AddImageAsync(default, default!, default!, default).ReturnsForAnyArgs(PictureA);

        var stored = await service.UploadImageAsync(Png, default);

        Assert.Equal(("image/png", Png.Length), (stored.ContentType, stored.Size));
        await _library.Received(1).AddImageAsync(UserId, "image/png", Png, Arg.Any<CancellationToken>());

        foreach (var bad in new[] { Array.Empty<byte>(), System.Text.Encoding.UTF8.GetBytes("<svg onload=alert(1)>"), new byte[EmailImageRules.MaxBytes + 1] })
        {
            await Assert.ThrowsAsync<BadRequestException>(() => service.UploadImageAsync(bad, default));
        }

        await _library.Received(1).AddImageAsync(Arg.Any<Guid>(), Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task TheAdminPreview_ShowsThePicturesInsideTheHtml()
    {
        var service = Admin();
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Text("Hello"), Picture(PictureA)).GetRawText()));
        _library.FindImageAsync(default, default, default).ReturnsForAnyArgs(new EmailLibraryImage { Id = PictureA, ContentType = "image/png", Data = Png });

        var html = await service.PreviewAsync(DesignId, default);

        Assert.Contains($"src=\"data:image/png;base64,{Convert.ToBase64String(Png)}\"", html);
        Assert.Contains("Hello", html);
    }

    [Fact]
    public async Task APictureThatIsMissingFromThePreview_IsLeftOut()
    {
        var service = Admin();
        _library.GetAsync(default, default, default).ReturnsForAnyArgs(Row(Doc(Picture(PictureA)).GetRawText()));
        _library.FindImageAsync(default, default, default).ReturnsForAnyArgs((EmailLibraryImage?)null);

        Assert.DoesNotContain("<img", await service.PreviewAsync(DesignId, default));
    }

    // --- A member ---------------------------------------------------------------------------------------------------------

    private EmailLibraryCatalogService Member(params string[] permissions)
    {
        _tenant.Set(AgencyId, UserId, "marketingmanager", permissions);
        _images.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _images.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        return new EmailLibraryCatalogService(_library, _images, _tenant, NullLogger<EmailLibraryCatalogService>.Instance);
    }

    private static EmailLibraryDesign Design(string body) =>
        new() { Id = DesignId, Name = "Welcome", Description = "d", Subject = "Hello", PreviewText = "p", BodyDoc = body };

    [Fact]
    public async Task EveryMemberCall_NeedsThePermissionToWriteATemplate_AndTouchesNothingWithout()
    {
        var service = Member(PermissionKeys.EmailTemplatesView, PermissionKeys.CampaignsCreate);

        await Assert.ThrowsAsync<ForbiddenException>(() => service.ListAsync(default));
        await Assert.ThrowsAsync<ForbiddenException>(() => service.PreviewAsync(DesignId, default));
        await Assert.ThrowsAsync<ForbiddenException>(() => service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default));

        await _library.DidNotReceiveWithAnyArgs().ListPublishedAsync(default, default, default);
        await _library.DidNotReceiveWithAnyArgs().FindPublishedAsync(default, default, default, default);
        await _images.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default!, default);
    }

    [Fact]
    public async Task TheGalleryListsThePublishedDesigns()
    {
        var service = Member(PermissionKeys.EmailTemplatesManage);
        _library.ListPublishedAsync(default, default, default).ReturnsForAnyArgs(
            [new EmailLibraryMemberRow { Id = DesignId, Name = "Welcome", Description = "d", Subject = "Hello", PreviewText = "p", UpdatedAt = Version }]);

        var list = await service.ListAsync(default);

        Assert.Equal("Welcome", Assert.Single(list).Name);
        await _library.Received(1).ListPublishedAsync(AgencyId, UserId, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ACopyCopiesEachPictureIntoTheProductOrClient_AndHandsBackTheDraftWithTheNewIds()
    {
        var service = Member(PermissionKeys.EmailTemplatesManage);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs(
            Design(Doc(Text("Hello"), Picture(PictureA), Picture(PictureB), Picture(PictureA)).GetRawText()));
        _library.PublishedImagesAsync(default, default, default!, default).ReturnsForAnyArgs(
        [
            new EmailLibraryImage { Id = PictureA, ContentType = "image/png", Data = Png },
            new EmailLibraryImage { Id = PictureB, ContentType = "image/gif", Data = [1, 2] }
        ]);
        var inserted = new List<(Guid Id, string Type, byte[] Data)>();
        _images.When(i => i.InsertAsync(Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<Guid>(), Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>()))
            .Do(call => inserted.Add((call.ArgAt<Guid>(3), call.ArgAt<string>(4), call.ArgAt<byte[]>(5))));

        var copy = await service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default);

        Assert.Equal(("Welcome", "Hello", "p"), (copy.Name, copy.Subject, copy.PreviewText));
        Assert.Equal(2, inserted.Count);
        Assert.Equal(["image/png", "image/gif"], inserted.Select(i => i.Type));
        var used = EmailImageRules.References(copy.BodyDoc);
        Assert.Equal(inserted.Select(i => i.Id).ToHashSet(), used.ToHashSet());
        Assert.DoesNotContain(PictureA, used);
        Assert.DoesNotContain(PictureB, used);
        await _images.Received(2).InsertAsync(AgencyId, UserId, WorkspaceId, Arg.Any<Guid>(), Arg.Any<string>(), Arg.Any<byte[]>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task ADesignWithNoPictures_CopiesNothing()
    {
        var service = Member(PermissionKeys.EmailTemplatesManage);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs(Design(Doc(Text("Hello")).GetRawText()));

        var copy = await service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default);

        Assert.Equal("Hello", plain(copy.BodyDoc));
        await _images.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default!, default);

        static string plain(JsonElement doc) => Platform.Helpers.RichText.RichTextDocument.ToPlainText(doc);
    }

    [Fact]
    public async Task ACopyIsRefused_ForAnUnknownProductOrClient_EmailNotEnabled_ANoWorkspace_AHiddenOrUnknownDesign()
    {
        var service = Member(PermissionKeys.EmailTemplatesManage);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs(Design(Doc(Text("x")).GetRawText()));

        await Assert.ThrowsAsync<BadRequestException>(() => service.CopyAsync(DesignId, new CopyLibraryDesignRequest(), default));

        _images.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);
        Assert.Equal("workspace_not_found", (await Assert.ThrowsAsync<NotFoundException>(
            () => service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default))).Code);

        _images.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _images.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);
        Assert.Equal("platform_not_enabled", (await Assert.ThrowsAsync<ConflictException>(
            () => service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default))).Code);

        _images.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs((EmailLibraryDesign?)null);
        Assert.Equal("library_template_not_found", (await Assert.ThrowsAsync<NotFoundException>(
            () => service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default))).Code);

        await _images.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default!, default);
    }

    [Fact]
    public async Task ADesignWhosePictureIsMissing_IsNotCopiedHalfWay()
    {
        var service = Member(PermissionKeys.EmailTemplatesManage);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs(Design(Doc(Picture(PictureA), Picture(PictureB)).GetRawText()));
        _library.PublishedImagesAsync(default, default, default!, default).ReturnsForAnyArgs(
            [new EmailLibraryImage { Id = PictureA, ContentType = "image/png", Data = Png }]);

        var failure = await Assert.ThrowsAsync<ConflictException>(
            () => service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default));

        Assert.Equal("library_picture_missing", failure.Code);
        await _images.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default!, default);
    }

    [Fact]
    public async Task TheMemberPreview_ShowsThePicturesInsideTheHtml()
    {
        var service = Member(PermissionKeys.EmailTemplatesManage);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs(Design(Doc(Picture(PictureA)).GetRawText()));
        _library.PublishedImagesAsync(default, default, default!, default).ReturnsForAnyArgs(
            [new EmailLibraryImage { Id = PictureA, ContentType = "image/png", Data = Png }]);

        Assert.Contains("data:image/png;base64,", await service.PreviewAsync(DesignId, default));
    }

    [Fact]
    public async Task NothingOfADesignIsLogged()
    {
        var logger = new TextLogger();
        _tenant.Set(AgencyId, UserId, "marketingmanager", [PermissionKeys.EmailTemplatesManage]);
        _images.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _images.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _library.FindPublishedAsync(default, default, default, default).ReturnsForAnyArgs(
            new EmailLibraryDesign { Id = DesignId, Name = "SECRET-NAME", Subject = "SECRET-SUBJECT", PreviewText = "p", BodyDoc = Doc(Text("SECRET-BODY")).GetRawText() });
        var service = new EmailLibraryCatalogService(_library, _images, _tenant, logger);

        await service.CopyAsync(DesignId, new CopyLibraryDesignRequest { WorkspaceId = WorkspaceId }, default);

        Assert.DoesNotContain("SECRET", logger.Text);
        Assert.NotEmpty(logger.Text);
    }

    private sealed class TextLogger : Microsoft.Extensions.Logging.ILogger<EmailLibraryCatalogService>
    {
        public string Text { get; private set; } = string.Empty;

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel logLevel) => true;

        public void Log<TState>(
            Microsoft.Extensions.Logging.LogLevel logLevel, Microsoft.Extensions.Logging.EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) => Text += formatter(state, exception) + "\n";
    }

    // --- The endpoints ---------------------------------------------------------------------------------------------------

    private static MethodInfo[] Actions<T>() =>
        typeof(T).GetMethods(BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly);

    private static string Route(MethodInfo action)
    {
        var http = action.GetCustomAttributes().OfType<HttpMethodAttribute>().Single();
        return $"{http.HttpMethods.Single()} {http.Template}";
    }

    [Fact]
    public void TheSiteAdminRoutes_AreUnderV1SiteEmailLibrary_AndNeedTheSiteAdminPolicy()
    {
        Assert.Equal("v1/site/email-library", typeof(SiteEmailLibraryController).GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.Equal(PolicyNames.SiteAdmin, typeof(SiteEmailLibraryController).GetCustomAttribute<AuthorizeAttribute>()!.Policy);
        Assert.Equal(
            ["DELETE {id:guid}", "GET ", "GET {id:guid}", "GET {id:guid}/layout", "GET {id:guid}/preview", "GET images/{id:guid}", "POST ", "POST images", "PUT {id:guid}", "PUT {id:guid}/layout", "PUT {id:guid}/published"],
            Actions<SiteEmailLibraryController>().Select(Route).Order());
        foreach (var action in Actions<SiteEmailLibraryController>())
        {
            Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>());
            Assert.Empty(action.GetCustomAttributes<AuthorizeAttribute>());
        }
    }

    [Fact]
    public void TheMemberRoutes_AreUnderV1EmailLibrary_AndNeedASignIn()
    {
        Assert.Equal("v1/email/library", typeof(EmailLibraryController).GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.Equal(PolicyNames.CanRead, typeof(EmailLibraryController).GetCustomAttribute<AuthorizeAttribute>()!.Policy);
        Assert.Equal(["GET ", "GET {id:guid}/preview", "POST {id:guid}/copy"], Actions<EmailLibraryController>().Select(Route).Order());
        foreach (var action in Actions<EmailLibraryController>())
        {
            Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>());
        }
    }

    [Fact]
    public void NoLibraryAnswerIsCached()
    {
        foreach (var action in Actions<SiteEmailLibraryController>().Concat(Actions<EmailLibraryController>()))
        {
            var cache = action.GetCustomAttribute<ResponseCacheAttribute>();
            // The picture sets its own header (no-store) in the action; everything else says so with the attribute.
            Assert.True(cache?.NoStore == true || action.Name == "Image", $"{action.Name} may be cached");
        }
    }

    [Fact]
    public void ThePictureUploadIsLimitedInSize_AndTakesAForm()
    {
        var upload = Actions<SiteEmailLibraryController>().Single(action => action.Name == "UploadImage");

        Assert.NotNull(upload.GetCustomAttribute<RequestSizeLimitAttribute>());
        Assert.Contains("multipart/form-data", upload.GetCustomAttribute<ConsumesAttribute>()!.ContentTypes);
    }
}
