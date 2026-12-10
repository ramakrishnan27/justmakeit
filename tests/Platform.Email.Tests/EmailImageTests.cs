using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Providers;
using Platform.Email.Services;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.RichText;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Tests;

/// <summary>Pictures inside an email: the rules of the document, the rendering, the upload, and how a message carries them.</summary>
public sealed class EmailImageTests
{
    private static readonly Guid AgencyId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid UserId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid WorkspaceId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid ImageId = Guid.Parse("44444444-4444-4444-4444-444444444444");
    private static readonly Guid OtherImageId = Guid.Parse("55555555-5555-5555-5555-555555555555");

    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3];
    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];
    private static readonly byte[] Gif = "GIF89a"u8.ToArray();

    private static JsonElement Doc(string content)
    {
        using var document = JsonDocument.Parse($$"""{"type":"doc","content":[{{content}}]}""");
        return document.RootElement.Clone();
    }

    private static string Picture(Guid id, string attrs = "") =>
        "{\"type\":\"emailImage\",\"attrs\":{\"imageId\":\"" + id + "\"" + attrs + "}}";

    private static string[] Problems(string content, bool email = true)
    {
        var errors = new ValidationErrors();
        RichTextDocument.Validate(Doc(content), "bodyDoc", errors, email);
        return errors.Any ? errors.ToDictionary()["bodyDoc"] : [];
    }

    // --- The picture itself ----------------------------------------------------------------------------------------------

    [Fact]
    public void ThePictureIsKnownFromItsFirstBytes_NotItsNameOrTheTypeClaimed()
    {
        Assert.Equal("image/png", EmailImageRules.Sniff(Png));
        Assert.Equal("image/jpeg", EmailImageRules.Sniff(Jpeg));
        Assert.Equal("image/gif", EmailImageRules.Sniff(Gif));
        Assert.Equal("image/gif", EmailImageRules.Sniff("GIF87a"u8));
    }

    [Theory]
    [InlineData("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>")]
    [InlineData("<html><body>not a picture</body></html>")]
    [InlineData("RIFF....WEBPVP8 ")]
    [InlineData("MZ this is a program")]
    [InlineData("")]
    public void ANonPicture_IsNotOne(string text) => Assert.Null(EmailImageRules.Sniff(System.Text.Encoding.UTF8.GetBytes(text)));

    [Fact]
    public void ATruncatedHeader_IsNotAPicture()
    {
        Assert.Null(EmailImageRules.Sniff(Png.AsSpan(0, 7)));
        Assert.Null(EmailImageRules.Sniff(Jpeg.AsSpan(0, 2)));
        Assert.Null(EmailImageRules.Sniff("GIF8"u8));
    }

    [Fact]
    public void TheContentIdIsStable_AndAValidMessageId() => Assert.Equal("44444444444444444444444444444444@images.mail", EmailImageRules.ContentId(ImageId));

    // --- The document ----------------------------------------------------------------------------------------------------

    [Fact]
    public void AnEmailMayHoldAPicture_WithItsDescriptionSizeAndAlignment()
    {
        Assert.Empty(Problems(Picture(ImageId)));
        Assert.Empty(Problems(Picture(ImageId, ",\"alt\":\"A red door\",\"size\":\"large\",\"textAlign\":\"center\"")));
        Assert.Empty(Problems(Picture(ImageId, ""","alt":null,"size":null,"textAlign":null""")));
    }

    [Fact]
    public void AStandardPost_RefusesAPicture() =>
        Assert.NotEmpty(Problems(Picture(ImageId), email: false));

    [Theory]
    [InlineData("")]
    [InlineData(",\"src\":\"https://example.com/a.png\"")]
    [InlineData(",\"size\":\"huge\"")]
    [InlineData(",\"size\":\"48px\"")]
    [InlineData(",\"textAlign\":\"justify\"")]
    [InlineData(",\"alt\":\"line\\nbreak\"")]
    public void APictureWithAnythingElse_IsRefused(string extra)
    {
        var content = extra.Length == 0
            ? """{"type":"emailImage","attrs":{}}"""
            : Picture(ImageId, extra);
        Assert.NotEmpty(Problems(content));
    }

    [Theory]
    [InlineData("not-an-id")]
    [InlineData("00000000-0000-0000-0000-000000000000")]
    [InlineData("44444444444444444444444444444444")]
    [InlineData("{44444444-4444-4444-4444-444444444444}")]
    public void APictureNeedsARealId(string id) =>
        Assert.NotEmpty(Problems("{\"type\":\"emailImage\",\"attrs\":{\"imageId\":\"" + id + "\"}}"));

    [Fact]
    public void APictureWithNoSettings_IsRefused() => Assert.NotEmpty(Problems("""{"type":"emailImage"}"""));

    [Fact]
    public void ADescriptionIsAtMost200Characters()
    {
        Assert.Empty(Problems(Picture(ImageId, $",\"alt\":\"{new string('a', RichTextDocument.MaxImageAltLength)}\"")));
        Assert.NotEmpty(Problems(Picture(ImageId, $",\"alt\":\"{new string('a', RichTextDocument.MaxImageAltLength + 1)}\"")));
    }

    [Fact]
    public void APictureStandsBetweenTheBlocks_NotInAListAQuoteOrAParagraph()
    {
        Assert.NotEmpty(Problems($$"""{"type":"blockquote","content":[{{Picture(ImageId)}}]}"""));
        Assert.NotEmpty(Problems($$"""{"type":"bulletList","content":[{"type":"listItem","content":[{{Picture(ImageId)}}]}]}"""));
        Assert.NotEmpty(Problems($$"""{"type":"paragraph","content":[{{Picture(ImageId)}}]}"""));
    }

    [Fact]
    public void AnEmailHoldsAtMostFivePictures()
    {
        var five = string.Join(",", Enumerable.Range(0, RichTextDocument.MaxEmailImages).Select(_ => Picture(ImageId)));
        Assert.Empty(Problems(five));
        Assert.NotEmpty(Problems(five + "," + Picture(ImageId)));
    }

    [Fact]
    public void TheStandardProfilesNodeList_DoesNotIncludeThePicture() =>
        Assert.DoesNotContain(RichTextDocument.EmailImage, RichTextDocument.NodeTypes);

    [Fact]
    public void ThePlainTextOfAnEmail_SaysThereIsAPicture()
    {
        var text = RichTextDocument.ToPlainText(Doc(
            """{"type":"paragraph","content":[{"type":"text","text":"Hello"}]},""" + Picture(ImageId, ",\"alt\":\"A red door\"") + "," + Picture(OtherImageId)));
        Assert.Equal("Hello\n\n[Image: A red door]\n\n[Image]", text);
    }

    [Fact]
    public void References_ListEachPictureOnce_InOrder()
    {
        var doc = Doc(Picture(ImageId) + "," + Picture(OtherImageId) + "," + Picture(ImageId)
                      + ",{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"x\"}]}");
        Assert.Equal([ImageId, OtherImageId], EmailImageRules.References(doc));
        Assert.Empty(EmailImageRules.References(null));
        Assert.Empty(EmailImageRules.References(Doc("""{"type":"paragraph"}""")));
    }

    // --- The email -------------------------------------------------------------------------------------------------------

    [Fact]
    public void TheEmailShowsAPicture_AtItsSizeAndAlignment_WithItsDescriptionEncoded()
    {
        var html = EmailRenderer.ToHtml(
            "S", "", Doc(Picture(ImageId, ",\"alt\":\"A \\\"red\\\" <door>\",\"size\":\"small\",\"textAlign\":\"center\"")),
            imageSource: id => id == ImageId ? "cid:abc@images.mail" : null);

        Assert.Contains("text-align:center;", html);
        Assert.Contains("src=\"cid:abc@images.mail\"", html);
        Assert.Contains("alt=\"A &quot;red&quot; &lt;door&gt;\"", html);
        Assert.Contains("width=\"160\"", html);
        Assert.Contains("max-width:100%;height:auto", html);
        Assert.DoesNotContain("<door>", html);
    }

    [Theory]
    [InlineData("small", 160)]
    [InlineData("medium", 320)]
    [InlineData("large", 552)]
    [InlineData("bogus", 320)]
    public void ThePictureIsDrawnAtOneOfThreeWidths(string size, int width)
    {
        var html = EmailRenderer.ToHtml("S", "", Doc(Picture(ImageId, $",\"size\":\"{size}\"")), imageSource: _ => "cid:x");
        Assert.Contains($"width=\"{width}\"", html);
    }

    [Fact]
    public void APictureWithNothingToShowItself_IsLeftOut()
    {
        var doc = Doc("""{"type":"paragraph","content":[{"type":"text","text":"Before"}]},""" + Picture(ImageId));

        Assert.DoesNotContain("<img", EmailRenderer.ToHtml("S", "", doc));
        Assert.DoesNotContain("<img", EmailRenderer.ToHtml("S", "", doc, imageSource: _ => null));
        Assert.Contains("Before", EmailRenderer.ToHtml("S", "", doc));
    }

    [Fact]
    public void ThePictureAddressIsEncoded_WhateverTheSourceSays() =>
        Assert.Contains(
            "src=\"cid:a&quot; onerror=&quot;x\"",
            EmailRenderer.ToHtml("S", "", Doc(Picture(ImageId)), imageSource: _ => "cid:a\" onerror=\"x"));

    [Fact]
    public void ThePicturesCountsNoLinksToTrack()
    {
        var doc = Doc(Picture(ImageId));
        Assert.Empty(EmailRenderer.WebLinks(doc));
    }

    // --- The message -----------------------------------------------------------------------------------------------------

    [Fact]
    public void AMessageWithPictures_CarriesThemInsideItself_AsPartsOfTheHtml()
    {
        var message = new SmtpMessage("Homes", "news@example.com", null, "a@example.com", "Hello", "Plain")
        {
            HtmlBody = "<p><img src=\"cid:one@images.mail\"></p>",
            InlineImages = [new SmtpInlineImage("one@images.mail", "image/png", Png)]
        };

        using var mime = MailKitSmtpTransport.Compose(message);

        Assert.Equal("Plain", mime.TextBody);
        Assert.Contains("cid:one@images.mail", mime.HtmlBody);
        var picture = Assert.Single(mime.BodyParts.OfType<MimeKit.MimePart>(), part => part.ContentType.MimeType == "image/png");
        Assert.Equal("one@images.mail", picture.ContentId);
        Assert.Equal("inline", picture.ContentDisposition!.Disposition);
        using var buffer = new MemoryStream();
        picture.Content!.DecodeTo(buffer);
        Assert.Equal(Png, buffer.ToArray());
    }

    [Fact]
    public void AMessageWithNoPictures_IsAsItWas()
    {
        using var mime = MailKitSmtpTransport.Compose(
            new SmtpMessage("Homes", "news@example.com", null, "a@example.com", "Hello", "Plain") { HtmlBody = "<p>Html</p>" });

        Assert.IsType<MimeKit.MultipartAlternative>(mime.Body);
        Assert.DoesNotContain(mime.BodyParts.OfType<MimeKit.MimePart>(), part => part.ContentType.MediaType == "image");
    }

    // --- The service -----------------------------------------------------------------------------------------------------

    private readonly IEmailImageRepository _repository = Substitute.For<IEmailImageRepository>();
    private readonly TenantContext _tenant = new();

    private EmailImageService Service(params string[] permissions)
    {
        _tenant.Set(AgencyId, UserId, "marketingmanager", permissions);
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        return new EmailImageService(_repository, _tenant, NullLogger<EmailImageService>.Instance);
    }

    [Theory]
    [InlineData(PermissionKeys.EmailTemplatesManage)]
    [InlineData(PermissionKeys.CampaignsCreate)]
    public async Task EitherPermissionToWriteAnEmail_MayAddAPicture(string permission)
    {
        var response = await Service(permission).UploadAsync(WorkspaceId, Png, default);

        Assert.Equal("image/png", response.ContentType);
        Assert.Equal(Png.Length, response.Size);
        Assert.Equal(WorkspaceId, response.WorkspaceId);
        await _repository.Received(1).InsertAsync(AgencyId, UserId, WorkspaceId, response.Id, "image/png", Png, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task SomeoneWhoOnlyReadsEmails_MayNotAddAPicture_AndNothingIsStored()
    {
        var service = Service(PermissionKeys.EmailTemplatesView, PermissionKeys.CampaignsView);

        var failure = await Assert.ThrowsAsync<ForbiddenException>(() => service.UploadAsync(WorkspaceId, Png, default));

        Assert.Equal("insufficient_permission", failure.Code);
        await _repository.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default!, default);
    }

    [Theory]
    [InlineData(PermissionKeys.EmailTemplatesView)]
    [InlineData(PermissionKeys.CampaignsView)]
    public async Task EitherPermissionToSeeAnEmail_MayReadAPicture(string permission)
    {
        var service = Service(permission);
        _repository.FindAsync(AgencyId, UserId, ImageId, default).ReturnsForAnyArgs(
            new EmailImageData { Id = ImageId, WorkspaceId = WorkspaceId, ContentType = "image/png", Data = Png });

        Assert.Equal(Png, (await service.GetAsync(ImageId, default)).Data);
    }

    [Fact]
    public async Task APictureThatIsNotFound_IsNotFound()
    {
        var service = Service(PermissionKeys.EmailTemplatesView);
        _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs((EmailImageData?)null);

        Assert.Equal("email_image_not_found", (await Assert.ThrowsAsync<NotFoundException>(() => service.GetAsync(ImageId, default))).Code);
    }

    [Fact]
    public async Task SomeoneWithNeitherPermission_CannotReadAPicture()
    {
        var service = Service(PermissionKeys.DashboardView);

        await Assert.ThrowsAsync<ForbiddenException>(() => service.GetAsync(ImageId, default));
        await _repository.DidNotReceiveWithAnyArgs().FindAsync(default, default, default, default);
    }

    [Fact]
    public async Task AFileThatIsNotAPicture_IsRefused_WhateverItIsCalled()
    {
        var service = Service(PermissionKeys.EmailTemplatesManage);

        var failure = await Assert.ThrowsAsync<BadRequestException>(
            () => service.UploadAsync(WorkspaceId, System.Text.Encoding.UTF8.GetBytes("<svg onload=alert(1)>"), default));

        Assert.Contains("file", failure.Errors!.Keys);
        await _repository.DidNotReceiveWithAnyArgs().InsertAsync(default, default, default, default, default!, default!, default);
    }

    [Fact]
    public async Task AnEmptyFile_AndATooLargeOne_AreRefused()
    {
        var service = Service(PermissionKeys.EmailTemplatesManage);
        var large = new byte[EmailImageRules.MaxBytes + 1];
        Png.CopyTo(large, 0);

        Assert.Contains("file", (await Assert.ThrowsAsync<BadRequestException>(() => service.UploadAsync(WorkspaceId, [], default))).Errors!.Keys);
        Assert.Contains("file", (await Assert.ThrowsAsync<BadRequestException>(() => service.UploadAsync(WorkspaceId, large, default))).Errors!.Keys);
    }

    [Fact]
    public async Task APictureOfExactlyTheLimit_IsAccepted()
    {
        var service = Service(PermissionKeys.EmailTemplatesManage);
        var exact = new byte[EmailImageRules.MaxBytes];
        Png.CopyTo(exact, 0);

        Assert.Equal(EmailImageRules.MaxBytes, (await service.UploadAsync(WorkspaceId, exact, default)).Size);
    }

    [Fact]
    public async Task APictureNeedsAProductOrClient_ThatExists_AndEmailEnabled()
    {
        var service = Service(PermissionKeys.EmailTemplatesManage);
        Assert.Contains("workspaceId", (await Assert.ThrowsAsync<BadRequestException>(() => service.UploadAsync(null, Png, default))).Errors!.Keys);

        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);
        Assert.Equal("workspace_not_found", (await Assert.ThrowsAsync<NotFoundException>(() => service.UploadAsync(WorkspaceId, Png, default))).Code);

        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);
        Assert.Equal("platform_not_enabled", (await Assert.ThrowsAsync<ConflictException>(() => service.UploadAsync(WorkspaceId, Png, default))).Code);
    }

    [Fact]
    public async Task ADocumentMayOnlyHoldPicturesOfItsOwnProductOrClient()
    {
        var doc = Doc(Picture(ImageId) + "," + Picture(OtherImageId)).GetRawText();
        _repository.ExistingAsync(AgencyId, UserId, WorkspaceId, default!, default).ReturnsForAnyArgs([ImageId]);

        var failure = await Assert.ThrowsAsync<BadRequestException>(
            () => EmailImageAccess.RequireReferencedAsync(_repository, AgencyId, UserId, WorkspaceId, doc, default));
        Assert.Contains("bodyDoc", failure.Errors!.Keys);

        _repository.ExistingAsync(AgencyId, UserId, WorkspaceId, default!, default).ReturnsForAnyArgs([ImageId, OtherImageId]);
        await EmailImageAccess.RequireReferencedAsync(_repository, AgencyId, UserId, WorkspaceId, doc, default);
    }

    [Fact]
    public async Task ADocumentWithNoPictures_AsksTheDatabaseNothing()
    {
        await EmailImageAccess.RequireReferencedAsync(
            _repository, AgencyId, UserId, WorkspaceId, Doc("""{"type":"paragraph"}""").GetRawText(), default);

        await _repository.DidNotReceiveWithAnyArgs().ExistingAsync(default, default, default, default!, default);
    }

    [Fact]
    public async Task ThePreviewShowsEachPictureAsADataAddress_AndLeavesOutOneThatIsGone()
    {
        _repository.LoadAsync(AgencyId, UserId, default!, default).ReturnsForAnyArgs(
            [new EmailImageData { Id = ImageId, WorkspaceId = WorkspaceId, ContentType = "image/png", Data = Png }]);

        var sources = await EmailImageAccess.PreviewSourcesAsync(
            _repository, AgencyId, UserId, Doc(Picture(ImageId) + "," + Picture(OtherImageId)).GetRawText(), default);

        Assert.Equal($"data:image/png;base64,{Convert.ToBase64String(Png)}", sources(ImageId));
        Assert.Null(sources(OtherImageId));
    }
}

/// <summary>The endpoints of the pictures: where they are, who may call them, and that nothing is cached or public.</summary>
public sealed class EmailImagesControllerTests
{
    private static readonly System.Reflection.MethodInfo[] Actions = typeof(Platform.Email.Controllers.EmailImagesController)
        .GetMethods(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.DeclaredOnly);

    [Fact]
    public void TheRoutes_AreUnderV1EmailImages()
    {
        Assert.Equal("v1/email/images", System.Reflection.CustomAttributeExtensions
            .GetCustomAttribute<Microsoft.AspNetCore.Mvc.RouteAttribute>(typeof(Platform.Email.Controllers.EmailImagesController))!.Template);
        Assert.Equal(
            ["GET {id:guid}", "POST "],
            Actions
                .Select(action => System.Reflection.CustomAttributeExtensions.GetCustomAttributes(action).OfType<Microsoft.AspNetCore.Mvc.Routing.HttpMethodAttribute>().Single())
                .Select(http => $"{http.HttpMethods.Single()} {http.Template}")
                .Order());
    }

    [Fact]
    public void EveryAction_NeedsASignIn_AndIsNeverAnonymous()
    {
        Assert.Equal(2, Actions.Length);
        foreach (var action in Actions)
        {
            Assert.Equal(
                PolicyNames.CanRead,
                System.Reflection.CustomAttributeExtensions.GetCustomAttributes<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>(action).Single().Policy);
            Assert.Empty(System.Reflection.CustomAttributeExtensions.GetCustomAttributes<Microsoft.AspNetCore.Authorization.AllowAnonymousAttribute>(action));
        }
    }

    [Fact]
    public void TheUploadIsLimitedInSize_AndTakesAForm()
    {
        var upload = Actions.Single(action => action.Name == "Upload");

        var limit = System.Reflection.CustomAttributeExtensions.GetCustomAttribute<Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute>(upload);
        Assert.NotNull(limit);
        Assert.Contains("multipart/form-data", System.Reflection.CustomAttributeExtensions.GetCustomAttribute<Microsoft.AspNetCore.Mvc.ConsumesAttribute>(upload)!.ContentTypes);
    }
}
