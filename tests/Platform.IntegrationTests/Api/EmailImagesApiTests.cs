using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Dapper;
using Platform.Infrastructure.Data;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// Pictures inside emails (024_email_images.sql) end to end, connecting as <c>app_user</c> as in production: an upload keeps the
/// bytes and the type found in them, a file that is not a picture is refused whatever it is called, a picture is readable only by the
/// organization that added it, a template may only refer to pictures of its own product or client, and the preview shows them as
/// data addresses. Written, run only where <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class EmailImagesApiTests(PostgresFixture postgres) : IAsyncLifetime
{
    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];

    private ApiTestHost _host = null!;

    public async Task InitializeAsync()
    {
        DapperConfiguration.Configure();
        _host = await ApiTestHost.StartWithDatabaseAsync(postgres);
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<(Session Session, Guid WorkspaceId)> OrganizationAsync(string model = "company", bool emailEnabled = true)
    {
        var session = await _host.RegisterAsync(businessModel: model);
        if (emailEnabled)
        {
            await using var owner = await _host.Database.OpenOwnerAsync();
            await owner.ExecuteAsync(
                "INSERT INTO organization_channels (agency_id, channel_id) SELECT @agencyId, id FROM channels WHERE icon_key = 'email'",
                new { agencyId = session.AgencyId });
        }

        var workspaces = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/workspaces", session.AccessToken));
        return (session, workspaces[0].GetProperty("id").GetGuid());
    }

    private async Task<HttpResponseMessage> UploadAsync(Session session, Guid? workspaceId, byte[] bytes, string fileName = "photo.png", string type = "image/png")
    {
        using var form = new MultipartFormDataContent();
        if (workspaceId is { } id)
        {
            form.Add(new StringContent(id.ToString()), "workspaceId");
        }

        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(type);
        form.Add(file, "file", fileName);

        using var request = new HttpRequestMessage(HttpMethod.Post, "/v1/email/images") { Content = form };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.AccessToken);
        return await _host.Client.SendAsync(request);
    }

    private async Task<Guid> AddPictureAsync(Session session, Guid workspaceId)
    {
        var response = await UploadAsync(session, workspaceId, Png);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ApiTestHost.ReadJsonAsync(response)).GetProperty("id").GetGuid();
    }

    private static object TemplateBody(Guid workspaceId, params Guid[] pictures) => new
    {
        workspaceId,
        name = "With pictures",
        subject = "Winter offer",
        previewText = "",
        bodyDoc = new
        {
            type = "doc",
            content = pictures
                .Select(id => (object)new { type = "emailImage", attrs = new { imageId = id.ToString(), alt = "A red door", size = "small", textAlign = "center" } })
                .Append(new { type = "paragraph", content = new object[] { new { type = "text", text = "Hello" } } })
                .ToArray()
        }
    };

    [Fact]
    public async Task APictureIsStoredWithTheTypeFoundInIt_AndReadBackAsItWas()
    {
        var (session, workspaceId) = await OrganizationAsync();

        var response = await UploadAsync(session, workspaceId, Png, fileName: "logo.jpg", type: "image/jpeg");
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await ApiTestHost.ReadJsonAsync(response);
        Assert.Equal("image/png", created.GetProperty("contentType").GetString());
        Assert.Equal(Png.Length, created.GetProperty("size").GetInt32());

        var read = await _host.GetAsync($"/v1/email/images/{created.GetProperty("id").GetGuid()}", session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        Assert.Equal("image/png", read.Content.Headers.ContentType?.MediaType);
        Assert.Equal(Png, await read.Content.ReadAsByteArrayAsync());
        Assert.Contains("nosniff", read.Headers.GetValues("X-Content-Type-Options"));
        Assert.Contains("sandbox", read.Headers.GetValues("Content-Security-Policy").Single());
    }

    [Theory]
    [InlineData("<svg xmlns=\"http://www.w3.org/2000/svg\" onload=\"alert(1)\"/>", "evil.png", "image/png")]
    [InlineData("<html><script>alert(1)</script></html>", "page.gif", "image/gif")]
    [InlineData("", "empty.png", "image/png")]
    public async Task AFileThatIsNotAPicture_IsRefused_WhateverItIsCalledAndClaimsToBe(string content, string name, string type)
    {
        var (session, workspaceId) = await OrganizationAsync();

        var response = await UploadAsync(session, workspaceId, System.Text.Encoding.UTF8.GetBytes(content), name, type);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.True((await ApiTestHost.ReadJsonAsync(response)).GetProperty("errors").TryGetProperty("file", out _));
    }

    [Fact]
    public async Task APictureOverOneMegabyte_IsRefused()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var large = new byte[1_048_577];
        Png.CopyTo(large, 0);

        var response = await UploadAsync(session, workspaceId, large);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task APictureNeedsAProductOrClientOfTheOrganization_AndEmailEnabled()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, otherWorkspace) = await OrganizationAsync();
        var (disabled, disabledWorkspace) = await OrganizationAsync(emailEnabled: false);

        Assert.Equal(HttpStatusCode.BadRequest, (await UploadAsync(session, null, Png)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await UploadAsync(session, otherWorkspace, Png)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await UploadAsync(disabled, disabledWorkspace, Png)).StatusCode);
        Assert.NotEqual(workspaceId, otherWorkspace);
        Assert.NotNull(other);
    }

    [Fact]
    public async Task AnotherOrganization_CannotReadAPicture_AndASignedOutVisitorCannotEither()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync();
        var id = await AddPictureAsync(session, workspaceId);

        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/email/images/{id}", other.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _host.GetAsync($"/v1/email/images/{id}")).StatusCode);
    }

    [Fact]
    public async Task ATemplateMayHoldPicturesOfItsOwnProductOrClient_AndThePreviewShowsThem()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var picture = await AddPictureAsync(session, workspaceId);

        var created = await _host.PostAsync("/v1/email/templates", TemplateBody(workspaceId, picture), session.AccessToken);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var template = await ApiTestHost.ReadJsonAsync(created);
        Assert.Contains("[Image: A red door]", template.GetProperty("bodyText").GetString());

        var preview = await _host.GetAsync($"/v1/email/templates/{template.GetProperty("id").GetGuid()}/preview", session.AccessToken);
        var html = await preview.Content.ReadAsStringAsync();
        Assert.Contains($"src=\"data:image/png;base64,{Convert.ToBase64String(Png)}\"", html);
        Assert.Contains("img-src data:", preview.Headers.GetValues("Content-Security-Policy").Single());
    }

    [Fact]
    public async Task ATemplateCannotRefer_ToAPictureThatDoesNotExist_OrThatIsAnotherOrganizations()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, otherWorkspace) = await OrganizationAsync();
        var theirs = await AddPictureAsync(other, otherWorkspace);

        foreach (var id in new[] { Guid.NewGuid(), theirs })
        {
            var response = await _host.PostAsync("/v1/email/templates", TemplateBody(workspaceId, id), session.AccessToken);

            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.True((await ApiTestHost.ReadJsonAsync(response)).GetProperty("errors").TryGetProperty("bodyDoc", out _));
        }
    }

    [Fact]
    public async Task ATemplateOfOneProductCannotUseAPictureOfAnotherProductOfTheSameOrganization()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var second = await ApiTestHost.ReadJsonAsync(await _host.PostAsync("/v1/workspaces", new { name = "Second" }, session.AccessToken));
        var secondId = second.GetProperty("id").GetGuid();
        var picture = await AddPictureAsync(session, secondId);

        var response = await _host.PostAsync("/v1/email/templates", TemplateBody(workspaceId, picture), session.AccessToken);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ASixthPictureInOneEmail_IsRefused()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var picture = await AddPictureAsync(session, workspaceId);

        var response = await _host.PostAsync(
            "/v1/email/templates", TemplateBody(workspaceId, Enumerable.Repeat(picture, 6).ToArray()), session.AccessToken);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task AnIndividualCreator_WhoWorksAlone_MayAddAPicture()
    {
        var (session, workspaceId) = await OrganizationAsync("creator");

        Assert.Equal(HttpStatusCode.Created, (await UploadAsync(session, workspaceId, Png)).StatusCode);
    }

    [Fact]
    public async Task ThePictureTableIsOnlyReadAndWrittenByTheApplicationRole_WithRowLevelSecurity()
    {
        var (session, workspaceId) = await OrganizationAsync();
        await AddPictureAsync(session, workspaceId);

        await using var owner = await _host.Database.OpenOwnerAsync();
        Assert.True(await owner.ExecuteScalarAsync<bool>(
            "SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE relname = 'email_images'"));
        Assert.False(await owner.ExecuteScalarAsync<bool>(
            "SELECT has_table_privilege('app_user', 'email_images', 'UPDATE') OR has_table_privilege('app_user', 'email_images', 'DELETE')"));
    }
}
