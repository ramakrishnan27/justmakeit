using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Dapper;
using Npgsql;
using Platform.Auth.Services;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// The library of ready-made email designs (025_email_library.sql) end to end, connecting as <c>app_user</c> as in production: the
/// Site admin builds designs and their pictures; a member lists the published ones, previews one and copies one into a product (its
/// pictures are copied with new ids, nothing is saved); a hidden design is not offered and cannot be copied; an organization cannot
/// reach the Site admin routes or the library's tables. Written, run only where <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class EmailLibraryApiTests(PostgresFixture postgres) : AuthApiTestBase(postgres)
{
    private const string AdminPassword = "the site admin password";
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];

    private readonly Pbkdf2PasswordHasher _hasher = new(iterations: 1_000);

    private sealed record SiteSession(Guid UserId, string AccessToken);

    private async Task<SiteSession> SiteLoginAsync()
    {
        var email = $"root-{Guid.NewGuid():N}@example.com";
        var userId = Guid.NewGuid();
        await OwnerExecuteAsync(
            "INSERT INTO users (id, email, password_hash, full_name) VALUES (@userId, @email, @hash, 'Root'); INSERT INTO site_admins (user_id) VALUES (@userId)",
            new { userId, email, hash = _hasher.Hash(AdminPassword) });
        var response = await Host.PostAsync("/v1/site/login", new { email, password = AdminPassword });
        response.EnsureSuccessStatusCode();
        return new SiteSession(userId, ApiTestHost.SiteCookieValue(response)!);
    }

    private Task<HttpResponseMessage> SiteGetAsync(string path, SiteSession admin) =>
        Host.GetAsync(path, tokenCookie: admin.AccessToken, cookieName: ApiTestHost.SiteCookieName);

    private Task<HttpResponseMessage> SitePostAsync(string path, object body, SiteSession admin) =>
        Host.PostAsync(path, body, tokenCookie: admin.AccessToken, cookieName: ApiTestHost.SiteCookieName);

    private Task<HttpResponseMessage> SitePutAsync(string path, object body, SiteSession admin) =>
        Host.PutAsync(path, body, tokenCookie: admin.AccessToken, cookieName: ApiTestHost.SiteCookieName);

    private async Task<HttpResponseMessage> SiteDeleteAsync(string path, SiteSession admin)
    {
        using var request = new HttpRequestMessage(HttpMethod.Delete, path);
        request.Headers.Add("Cookie", $"{ApiTestHost.SiteCookieName}={admin.AccessToken}");
        return await Host.Client.SendAsync(request);
    }

    private async Task<Guid> UploadPictureAsync(SiteSession admin, byte[]? bytes = null, string type = "image/png")
    {
        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(bytes ?? Png);
        file.Headers.ContentType = new MediaTypeHeaderValue(type);
        form.Add(file, "file", "door.png");
        var response = await Host.PostAsync("/v1/site/email-library/images", form, tokenCookie: admin.AccessToken, cookieName: ApiTestHost.SiteCookieName);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ApiTestHost.ReadJsonAsync(response)).GetProperty("id").GetGuid();
    }

    private static object Design(string name, params Guid[] pictures) => new
    {
        name,
        description = "A friendly hello",
        subject = "Welcome aboard",
        previewText = "Glad you are here",
        bodyDoc = new
        {
            type = "doc",
            content = new object[] { new { type = "paragraph", content = new object[] { new { type = "text", text = "Hello" } } } }
                .Concat(pictures.Select(id => (object)new { type = "emailImage", attrs = new { imageId = id.ToString(), alt = "A door", size = "small" } }))
                .ToArray()
        }
    };

    private async Task<Guid> AddDesignAsync(SiteSession admin, string name, bool published = true, params Guid[] pictures)
    {
        var body = JsonSerializer.SerializeToElement(Design(name, pictures));
        var payload = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(body.GetRawText())!;
        payload["isPublished"] = JsonSerializer.SerializeToElement(published);
        var response = await SitePostAsync("/v1/site/email-library", payload, admin);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ApiTestHost.ReadJsonAsync(response)).GetProperty("id").GetGuid();
    }

    private async Task<(Session Session, Guid WorkspaceId)> OrganizationAsync(string model = "company", bool emailEnabled = true)
    {
        var session = await Host.RegisterAsync(businessModel: model);
        if (emailEnabled)
        {
            await OwnerExecuteAsync(
                "INSERT INTO organization_channels (agency_id, channel_id) SELECT @agencyId, id FROM channels WHERE icon_key = 'email'",
                new { agencyId = session.AgencyId });
        }

        var workspaces = await ApiTestHost.ReadJsonAsync(await Host.GetAsync("/v1/workspaces", session.AccessToken));
        return (session, workspaces[0].GetProperty("id").GetGuid());
    }

    // --- The Site admin -----------------------------------------------------------------------------------------------

    [Fact]
    public async Task ADesignIsAddedListedReadChangedHiddenAndDeleted()
    {
        var admin = await SiteLoginAsync();

        var id = await AddDesignAsync(admin, "Welcome");
        var list = await ApiTestHost.ReadJsonAsync(await SiteGetAsync("/v1/site/email-library", admin));
        var read = await ApiTestHost.ReadJsonAsync(await SiteGetAsync($"/v1/site/email-library/{id}", admin));

        Assert.Equal("Welcome", Assert.Single(list.EnumerateArray()).GetProperty("name").GetString());
        Assert.True(list[0].GetProperty("isPublished").GetBoolean());
        Assert.Equal("Hello", read.GetProperty("bodyText").GetString());

        var version = read.GetProperty("updatedAt").GetString();
        var changed = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(JsonSerializer.SerializeToElement(Design("Welcome", [])).GetRawText())!;
        changed["subject"] = JsonSerializer.SerializeToElement("A new subject");
        changed["expectedUpdatedAt"] = JsonSerializer.SerializeToElement(version);
        var updated = await SitePutAsync($"/v1/site/email-library/{id}", changed, admin);
        Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
        Assert.Equal("A new subject", (await ApiTestHost.ReadJsonAsync(updated)).GetProperty("subject").GetString());

        // The old version is refused.
        var stale = await SitePutAsync($"/v1/site/email-library/{id}", changed, admin);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal("library_template_changed", (await ApiTestHost.ReadJsonAsync(stale)).GetProperty("code").GetString());

        Assert.Equal(HttpStatusCode.NoContent, (await SitePutAsync($"/v1/site/email-library/{id}/published", new { isPublished = false }, admin)).StatusCode);
        Assert.False((await ApiTestHost.ReadJsonAsync(await SiteGetAsync($"/v1/site/email-library/{id}", admin))).GetProperty("isPublished").GetBoolean());

        Assert.Equal(HttpStatusCode.NoContent, (await SiteDeleteAsync($"/v1/site/email-library/{id}", admin)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SiteGetAsync($"/v1/site/email-library/{id}", admin)).StatusCode);
    }

    [Fact]
    public async Task ANameIsUniqueWhateverTheLetterCase_AndABadDesignIsRefused()
    {
        var admin = await SiteLoginAsync();
        await AddDesignAsync(admin, "Welcome");

        var duplicate = await SitePostAsync("/v1/site/email-library", Design("WELCOME"), admin);
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Equal("library_template_exists", (await ApiTestHost.ReadJsonAsync(duplicate)).GetProperty("code").GetString());

        var bad = await SitePostAsync("/v1/site/email-library", new { name = "", subject = "", bodyDoc = new { type = "doc", content = Array.Empty<object>() } }, admin);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);

        var ghost = await SitePostAsync("/v1/site/email-library", Design("Ghost", Guid.NewGuid()), admin);
        Assert.Equal(HttpStatusCode.BadRequest, ghost.StatusCode);
    }

    [Fact]
    public async Task APictureIsKeptWithTheTypeFoundInIt_AndAnSvgPosingAsAPngIsRefused()
    {
        var admin = await SiteLoginAsync();
        var id = await UploadPictureAsync(admin);

        var read = await SiteGetAsync($"/v1/site/email-library/images/{id}", admin);
        Assert.Equal("image/png", read.Content.Headers.ContentType?.MediaType);
        Assert.Equal(Png, await read.Content.ReadAsByteArrayAsync());
        Assert.Equal("no-store", read.Headers.CacheControl?.ToString());

        var form = new MultipartFormDataContent();
        var file = new ByteArrayContent(System.Text.Encoding.UTF8.GetBytes("<svg onload=alert(1)>"));
        file.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        form.Add(file, "file", "evil.png");
        var refused = await Host.PostAsync("/v1/site/email-library/images", form, tokenCookie: admin.AccessToken, cookieName: ApiTestHost.SiteCookieName);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
    }

    [Fact]
    public async Task AMemberOfAnOrganization_CannotUseTheSiteAdminRoutes()
    {
        var admin = await SiteLoginAsync();
        var id = await AddDesignAsync(admin, "Welcome");
        var (session, _) = await OrganizationAsync();

        foreach (var path in new[] { "/v1/site/email-library", $"/v1/site/email-library/{id}", $"/v1/site/email-library/{id}/preview" })
        {
            Assert.True((await Host.GetAsync(path, session.AccessToken)).StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized, path);
        }

        Assert.True((await Host.PostAsync("/v1/site/email-library", Design("Mine"), session.AccessToken)).StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Host.GetAsync("/v1/site/email-library")).StatusCode);
    }

    // --- A design drawn on the canvas (026_email_library_layouts.sql) ------------------------------------------------

    private static object Drawn(string name, Guid picture) => new
    {
        name,
        description = "",
        bodyDoc = new
        {
            type = "doc",
            content = new object[] { new { type = "emailImage", attrs = new { imageId = picture.ToString(), alt = name, size = "large", textAlign = "center" } } }
        }
    };

    [Fact]
    public async Task ADesignWithNoSubject_GetsItsNameAsTheSubject_AndNoPreviewText()
    {
        var admin = await SiteLoginAsync();
        var picture = await UploadPictureAsync(admin);

        var created = await SitePostAsync("/v1/site/email-library", Drawn("Spring sale", picture), admin);

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var body = await ApiTestHost.ReadJsonAsync(created);
        Assert.Equal("Spring sale", body.GetProperty("subject").GetString());
        Assert.Equal(string.Empty, body.GetProperty("previewText").GetString());
    }

    [Fact]
    public async Task TheCanvasOfADesignIsKept_ReadBackAsSent_AndReplaced()
    {
        var admin = await SiteLoginAsync();
        var picture = await UploadPictureAsync(admin);
        var id = (await ApiTestHost.ReadJsonAsync(await SitePostAsync("/v1/site/email-library", Drawn("Spring sale", picture), admin))).GetProperty("id").GetGuid();

        var none = await ApiTestHost.ReadJsonAsync(await SiteGetAsync($"/v1/site/email-library/{id}/layout", admin));
        Assert.Equal(JsonValueKind.Null, none.GetProperty("layout").ValueKind);

        var layout = new { frame = new { width = 1104, height = 1500 }, objects = new object[] { new { type = "StaticText", metadata = new { text = "Hello" } } } };
        Assert.Equal(HttpStatusCode.NoContent, (await SitePutAsync($"/v1/site/email-library/{id}/layout", new { layout }, admin)).StatusCode);
        var read = await ApiTestHost.ReadJsonAsync(await SiteGetAsync($"/v1/site/email-library/{id}/layout", admin));
        Assert.Equal(1500, read.GetProperty("layout").GetProperty("frame").GetProperty("height").GetInt32());
        Assert.Equal("Hello", read.GetProperty("layout").GetProperty("objects")[0].GetProperty("metadata").GetProperty("text").GetString());

        var replaced = new { frame = new { width = 1104, height = 900 }, objects = Array.Empty<object>() };
        Assert.Equal(HttpStatusCode.NoContent, (await SitePutAsync($"/v1/site/email-library/{id}/layout", new { layout = replaced }, admin)).StatusCode);
        Assert.Equal(900, (await ApiTestHost.ReadJsonAsync(await SiteGetAsync($"/v1/site/email-library/{id}/layout", admin))).GetProperty("layout").GetProperty("frame").GetProperty("height").GetInt32());
    }

    [Fact]
    public async Task ABadLayoutIsRefused_ALayoutForNoDesignIs404_AndNoLayoutIsLeftBehindByADeletedDesign()
    {
        var admin = await SiteLoginAsync();
        var picture = await UploadPictureAsync(admin);
        var id = (await ApiTestHost.ReadJsonAsync(await SitePostAsync("/v1/site/email-library", Drawn("Spring sale", picture), admin))).GetProperty("id").GetGuid();

        Assert.Equal(HttpStatusCode.BadRequest, (await SitePutAsync($"/v1/site/email-library/{id}/layout", new { layout = new[] { 1, 2 } }, admin)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SitePutAsync($"/v1/site/email-library/{id}/layout", new { }, admin)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SitePutAsync($"/v1/site/email-library/{Guid.NewGuid()}/layout", new { layout = new { objects = Array.Empty<object>() } }, admin)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SiteGetAsync($"/v1/site/email-library/{Guid.NewGuid()}/layout", admin)).StatusCode);

        await SitePutAsync($"/v1/site/email-library/{id}/layout", new { layout = new { objects = Array.Empty<object>() } }, admin);
        Assert.Equal(HttpStatusCode.NoContent, (await SiteDeleteAsync($"/v1/site/email-library/{id}", admin)).StatusCode);
        Assert.Equal(0, await OwnerQueryAsync<long>("SELECT count(*) FROM email_library_layouts WHERE template_id = @id", new { id }));
    }

    [Fact]
    public async Task AMemberCannotReadOrWriteACanvas()
    {
        var admin = await SiteLoginAsync();
        var picture = await UploadPictureAsync(admin);
        var id = (await ApiTestHost.ReadJsonAsync(await SitePostAsync("/v1/site/email-library", Drawn("Spring sale", picture), admin))).GetProperty("id").GetGuid();
        var (session, _) = await OrganizationAsync();

        Assert.True((await Host.GetAsync($"/v1/site/email-library/{id}/layout", session.AccessToken)).StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized);
        Assert.True((await Host.PutAsync($"/v1/site/email-library/{id}/layout", new { layout = new { objects = Array.Empty<object>() } }, session.AccessToken)).StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized);
    }

    // --- A member ------------------------------------------------------------------------------------------------------

    [Fact]
    public async Task AMemberSeesOnlyThePublishedDesigns_CanPreviewOne_AndNotAHiddenOne()
    {
        var admin = await SiteLoginAsync();
        var shown = await AddDesignAsync(admin, "Welcome");
        var hidden = await AddDesignAsync(admin, "Secret", published: false);
        var (session, workspaceId) = await OrganizationAsync();

        var list = await ApiTestHost.ReadJsonAsync(await Host.GetAsync("/v1/email/library", session.AccessToken));

        Assert.Equal("Welcome", Assert.Single(list.EnumerateArray()).GetProperty("name").GetString());
        Assert.False(list[0].TryGetProperty("bodyDoc", out _));
        var preview = await Host.GetAsync($"/v1/email/library/{shown}/preview", session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        Assert.Contains("img-src data:", preview.Headers.GetValues("Content-Security-Policy").Single());
        Assert.Equal(HttpStatusCode.NotFound, (await Host.GetAsync($"/v1/email/library/{hidden}/preview", session.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Host.PostAsync($"/v1/email/library/{hidden}/copy", new { workspaceId }, session.AccessToken)).StatusCode);
    }

    [Fact]
    public async Task ACopyCopiesThePicturesIntoTheProduct_RemapsTheIds_AndSavesNoTemplate()
    {
        var admin = await SiteLoginAsync();
        var picture = await UploadPictureAsync(admin);
        var design = await AddDesignAsync(admin, "Welcome", true, picture);
        var (session, workspaceId) = await OrganizationAsync();

        var response = await Host.PostAsync($"/v1/email/library/{design}/copy", new { workspaceId }, session.AccessToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var copy = await ApiTestHost.ReadJsonAsync(response);
        var used = copy.GetProperty("bodyDoc").GetProperty("content").EnumerateArray()
            .Single(node => node.GetProperty("type").GetString() == "emailImage").GetProperty("attrs").GetProperty("imageId").GetGuid();
        Assert.NotEqual(picture, used);
        Assert.Equal("Welcome", copy.GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.OK, (await Host.GetAsync($"/v1/email/images/{used}", session.AccessToken)).StatusCode);
        Assert.Equal(1, await OwnerQueryAsync<long>("SELECT count(*) FROM email_images WHERE agency_id = @agencyId AND workspace_id = @workspaceId", new { agencyId = session.AgencyId, workspaceId }));
        Assert.Equal(0, await OwnerQueryAsync<long>("SELECT count(*) FROM email_templates"));
        // The library's own picture is never an organization's.
        Assert.Equal(1, await OwnerQueryAsync<long>("SELECT count(*) FROM email_library_images"));
    }

    [Fact]
    public async Task ACopyThenSavedAsATemplate_IsAnOrdinaryTemplateWithItsOwnPicture()
    {
        var admin = await SiteLoginAsync();
        var design = await AddDesignAsync(admin, "Welcome", true, await UploadPictureAsync(admin));
        var (session, workspaceId) = await OrganizationAsync();
        var copy = await ApiTestHost.ReadJsonAsync(await Host.PostAsync($"/v1/email/library/{design}/copy", new { workspaceId }, session.AccessToken));

        var saved = await Host.PostAsync(
            "/v1/email/templates",
            new { workspaceId, name = copy.GetProperty("name").GetString(), subject = copy.GetProperty("subject").GetString(), previewText = copy.GetProperty("previewText").GetString(), bodyDoc = copy.GetProperty("bodyDoc") },
            session.AccessToken);

        Assert.Equal(HttpStatusCode.Created, saved.StatusCode);
    }

    [Fact]
    public async Task ACopyIsRefused_ForAnotherOrganizationsProduct_EmailNotEnabled_AndNoProduct()
    {
        var admin = await SiteLoginAsync();
        var design = await AddDesignAsync(admin, "Welcome");
        var (session, workspaceId) = await OrganizationAsync();
        var (_, otherWorkspace) = await OrganizationAsync();
        var (disabled, disabledWorkspace) = await OrganizationAsync(emailEnabled: false);

        Assert.Equal(HttpStatusCode.NotFound, (await Host.PostAsync($"/v1/email/library/{design}/copy", new { workspaceId = otherWorkspace }, session.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await Host.PostAsync($"/v1/email/library/{design}/copy", new { workspaceId = disabledWorkspace }, disabled.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Host.PostAsync($"/v1/email/library/{design}/copy", new { }, session.AccessToken)).StatusCode);
        Assert.NotEqual(Guid.Empty, workspaceId);
    }

    [Fact]
    public async Task ADeletedDesign_LeavesWhatWasMadeFromItAlone()
    {
        var admin = await SiteLoginAsync();
        var design = await AddDesignAsync(admin, "Welcome", true, await UploadPictureAsync(admin));
        var (session, workspaceId) = await OrganizationAsync();
        var copy = await ApiTestHost.ReadJsonAsync(await Host.PostAsync($"/v1/email/library/{design}/copy", new { workspaceId }, session.AccessToken));
        var template = await ApiTestHost.ReadJsonAsync(await Host.PostAsync(
            "/v1/email/templates",
            new { workspaceId, name = "Mine", subject = "s", previewText = "", bodyDoc = copy.GetProperty("bodyDoc") },
            session.AccessToken));

        await SiteDeleteAsync($"/v1/site/email-library/{design}", admin);

        var read = await Host.GetAsync($"/v1/email/templates/{template.GetProperty("id").GetGuid()}", session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Host.PostAsync($"/v1/email/library/{design}/copy", new { workspaceId }, session.AccessToken)).StatusCode);
    }

    // --- The database ------------------------------------------------------------------------------------------------

    [Fact]
    public async Task TheApplicationRole_HasNoRightOnTheTables_AndTheFunctionsRefuseSomeoneWhoIsNotAllowed()
    {
        var (session, _) = await OrganizationAsync();
        await using var app = await Host.Database.OpenAppAsync(session.AgencyId, session.UserId);

        foreach (var table in new[] { "email_library_templates", "email_library_images", "email_library_layouts" })
        {
            var refused = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteScalarAsync<long>($"SELECT count(*) FROM {table}"));
            Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
        }

        // A member who is not a Site admin cannot call the Site admin's functions.
        var notAdmin = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteScalarAsync<long>("SELECT count(*) FROM site_admin_email_library_list()"));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, notAdmin.SqlState);

        // And the internal check is not theirs to call at all.
        var internalCheck = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteScalarAsync<bool>("SELECT email_library_caller_allowed()"));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, internalCheck.SqlState);

        // A connection with no organization cannot use the member functions.
        await using var anonymous = await Host.Database.OpenAppAsync(null, session.UserId);
        var noOrganization = await Assert.ThrowsAsync<PostgresException>(() => anonymous.ExecuteScalarAsync<long>("SELECT count(*) FROM member_email_library_list()"));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, noOrganization.SqlState);
    }

    [Fact]
    public async Task ADeactivatedOrganization_CannotUseTheLibrary()
    {
        var admin = await SiteLoginAsync();
        await AddDesignAsync(admin, "Welcome");
        var (session, _) = await OrganizationAsync();
        await OwnerExecuteAsync("UPDATE agencies SET is_active = false WHERE id = @agencyId", new { agencyId = session.AgencyId });

        var response = await Host.GetAsync("/v1/email/library", session.AccessToken);

        Assert.True(response.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized);
    }
}
