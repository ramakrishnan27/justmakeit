using System.Net;
using System.Text.Json;
using Dapper;
using Npgsql;
using Platform.Infrastructure.Data;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// Email templates (019_email_templates.sql) end to end, connecting as <c>app_user</c> as in production: add, read, change with the
/// version that was loaded, copy and delete; the preview as an inert page; the Email platform having to be enabled; deleted products
/// left out; no organization able to read or touch another's templates; and the table's own rules. Written, run only where
/// <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class EmailTemplatesApiTests(PostgresFixture postgres) : IAsyncLifetime
{
    private ApiTestHost _host = null!;

    public async Task InitializeAsync()
    {
        DapperConfiguration.Configure();
        _host = await ApiTestHost.StartWithDatabaseAsync(postgres);
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task OwnerExecuteAsync(string sql, object? parameters = null)
    {
        await using var owner = await _host.Database.OpenOwnerAsync();
        await owner.ExecuteAsync(sql, parameters);
    }

    private async Task<(Session Session, Guid WorkspaceId)> OrganizationAsync(string model = "company", bool emailEnabled = true)
    {
        var session = await _host.RegisterAsync(businessModel: model);
        if (emailEnabled)
        {
            await OwnerExecuteAsync(
                "INSERT INTO organization_channels (agency_id, channel_id) SELECT @agencyId, id FROM channels WHERE icon_key = 'email'",
                new { agencyId = session.AgencyId });
        }

        var workspaces = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/workspaces", session.AccessToken));
        return (session, workspaces[0].GetProperty("id").GetGuid());
    }

    private static object Body(Guid? workspaceId, string name = "Ad one", string subject = "Winter offer", string text = "Hello there", object? expectedUpdatedAt = null) =>
        new
        {
            workspaceId,
            name,
            subject,
            previewText = "Only this week",
            bodyDoc = new { type = "doc", content = new object[] { new { type = "paragraph", content = new object[] { new { type = "text", text } } } } },
            expectedUpdatedAt
        };

    private async Task<JsonElement> AddAsync(Session session, Guid workspaceId, string name = "Ad one")
    {
        var response = await _host.PostAsync("/v1/email/templates", Body(workspaceId, name), session.AccessToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ApiTestHost.ReadJsonAsync(response);
    }

    private static string Id(JsonElement template) => template.GetProperty("id").GetGuid().ToString();

    private static async Task<string> CodeAsync(HttpResponseMessage response) =>
        (await ApiTestHost.ReadJsonAsync(response)).GetProperty("code").GetString()!;

    [Theory]
    [InlineData("company")]
    [InlineData("agency")]
    [InlineData("creator")]
    public async Task ATemplateIsAddedReadAndListed_WithTheTextTheServerDerived(string model)
    {
        var (session, workspaceId) = await OrganizationAsync(model);

        var created = await AddAsync(session, workspaceId);
        var read = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/email/templates/{Id(created)}", session.AccessToken));
        var list = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/email/templates?workspaceId={workspaceId}", session.AccessToken));

        Assert.Equal("Hello there", read.GetProperty("bodyText").GetString());
        Assert.Equal("doc", read.GetProperty("bodyDoc").GetProperty("type").GetString());
        Assert.Equal(1, list.GetProperty("totalCount").GetInt32());
        Assert.True(list.GetProperty("emailEnabled").GetBoolean());
        Assert.Equal("Hello there", list.GetProperty("items")[0].GetProperty("excerpt").GetString());
    }

    [Fact]
    public async Task AnEdit_NeedsTheVersionThePageLoaded_AndASameNameIsRefused()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var created = await AddAsync(session, workspaceId);
        await AddAsync(session, workspaceId, "Other");
        var loaded = created.GetProperty("updatedAt");

        var edit = await _host.PutAsync($"/v1/email/templates/{Id(created)}", Body(null, subject: "New", expectedUpdatedAt: loaded), session.AccessToken);
        var stale = await _host.PutAsync($"/v1/email/templates/{Id(created)}", Body(null, subject: "Late", expectedUpdatedAt: loaded), session.AccessToken);
        var current = (await ApiTestHost.ReadJsonAsync(edit)).GetProperty("updatedAt");
        var taken = await _host.PutAsync($"/v1/email/templates/{Id(created)}", Body(null, name: "other", expectedUpdatedAt: current), session.AccessToken);
        var duplicateName = await _host.PostAsync("/v1/email/templates", Body(workspaceId, "AD ONE"), session.AccessToken);

        Assert.Equal(HttpStatusCode.OK, edit.StatusCode);
        Assert.Equal("email_template_changed", await CodeAsync(stale));
        Assert.Equal("email_template_exists", await CodeAsync(taken));
        Assert.Equal("email_template_exists", await CodeAsync(duplicateName));
    }

    [Fact]
    public async Task ACopyGetsAFreeName_AndADeleteRemovesIt()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var created = await AddAsync(session, workspaceId);

        var first = await ApiTestHost.ReadJsonAsync(await _host.PostAsync($"/v1/email/templates/{Id(created)}/duplicate", null, session.AccessToken));
        var second = await ApiTestHost.ReadJsonAsync(await _host.PostAsync($"/v1/email/templates/{Id(created)}/duplicate", null, session.AccessToken));
        var deleted = await _host.DeleteAsync($"/v1/email/templates/{Id(first)}", session.AccessToken);
        var gone = await _host.GetAsync($"/v1/email/templates/{Id(first)}", session.AccessToken);

        Assert.Equal("Copy of Ad one", first.GetProperty("name").GetString());
        Assert.Equal("Copy of Ad one (2)", second.GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
    }

    [Fact]
    public async Task ThePreviewIsAnInertHtmlPage()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var created = await AddAsync(session, workspaceId);

        var response = await _host.GetAsync($"/v1/email/templates/{Id(created)}/preview", session.AccessToken);
        var html = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType!.MediaType);
        Assert.Contains("sandbox", response.Headers.GetValues("Content-Security-Policy").Single());
        Assert.Contains("Hello there", html);
    }

    [Fact]
    public async Task WithEmailNotEnabled_NothingIsAddedOrChanged_ButWhatThereIsCanBeReadAndDeleted()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var created = await AddAsync(session, workspaceId);
        await OwnerExecuteAsync("DELETE FROM organization_channels WHERE agency_id = @agencyId", new { agencyId = session.AgencyId });

        var add = await _host.PostAsync("/v1/email/templates", Body(workspaceId, "New one"), session.AccessToken);
        var copy = await _host.PostAsync($"/v1/email/templates/{Id(created)}/duplicate", null, session.AccessToken);
        var list = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/email/templates", session.AccessToken));
        var deleted = await _host.DeleteAsync($"/v1/email/templates/{Id(created)}", session.AccessToken);

        Assert.Equal("platform_not_enabled", await CodeAsync(add));
        Assert.Equal("platform_not_enabled", await CodeAsync(copy));
        Assert.False(list.GetProperty("emailEnabled").GetBoolean());
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
    }

    [Fact]
    public async Task AnotherOrganization_SeesNothingAndCanTouchNothing()
    {
        var (mine, workspaceId) = await OrganizationAsync();
        var (theirs, _) = await OrganizationAsync();
        var created = await AddAsync(mine, workspaceId);

        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/email/templates/{Id(created)}", theirs.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/email/templates/{Id(created)}/preview", theirs.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _host.DeleteAsync($"/v1/email/templates/{Id(created)}", theirs.AccessToken)).StatusCode);
        Assert.Equal("workspace_not_found", await CodeAsync(await _host.PostAsync("/v1/email/templates", Body(workspaceId), theirs.AccessToken)));
        var list = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/email/templates", theirs.AccessToken));
        Assert.Equal(0, list.GetProperty("totalCount").GetInt32());
    }

    [Fact]
    public async Task TheTemplatesOfADeletedProduct_AreLeftOut()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var created = await AddAsync(session, workspaceId);
        await _host.PostAsync("/v1/workspaces", new { name = "Second" }, session.AccessToken);
        await _host.DeleteAsync($"/v1/workspaces/{workspaceId}", session.AccessToken);

        var list = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/email/templates", session.AccessToken));

        Assert.Equal(0, list.GetProperty("totalCount").GetInt32());
        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/email/templates/{Id(created)}", session.AccessToken)).StatusCode);
    }

    [Fact]
    public async Task TheContentList_ShowsTheTemplates_OnlyOfTheOrganization_AndNotOfADeletedProduct()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var created = await AddAsync(session, workspaceId);
        var (theirs, _) = await OrganizationAsync("agency");

        async Task<JsonElement> List(Session who, string query = "") =>
            await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/content/posts{query}", who.AccessToken));

        var mine = await List(session);
        var item = Assert.Single(mine.GetProperty("items").EnumerateArray().ToArray());
        Assert.Equal(Id(created), item.GetProperty("id").GetGuid().ToString());
        Assert.Equal("email_template", item.GetProperty("contentType").GetString());
        Assert.Equal("template", item.GetProperty("status").GetString());
        Assert.Equal("Winter offer", item.GetProperty("excerpt").GetString());
        Assert.Equal(1, mine.GetProperty("typeCounts").GetProperty("email_template").GetInt32());

        Assert.Equal(1, (await List(session, $"?type=email_template&workspaceId={workspaceId}&q=winter")).GetProperty("totalCount").GetInt32());
        Assert.Equal(0, (await List(session, "?q=100%25")).GetProperty("totalCount").GetInt32());
        Assert.Equal(0, (await List(session, "?status=draft")).GetProperty("totalCount").GetInt32());
        Assert.Equal(0, (await List(theirs)).GetProperty("totalCount").GetInt32());

        await _host.PostAsync("/v1/workspaces", new { name = "Second" }, session.AccessToken);
        await _host.DeleteAsync($"/v1/workspaces/{workspaceId}", session.AccessToken);
        Assert.Equal(0, (await List(session)).GetProperty("totalCount").GetInt32());
    }

    [Fact]
    public async Task ADrawnTemplate_KeepsItsCanvas_CopiesItWithDuplicate_AndNoOneElseCanReadIt()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync("agency");
        var layout = new { layout = new { frame = new { width = 1104, height = 1500 }, objects = Array.Empty<object>() } };
        // A blank subject takes the name, so a drawn email needs no subject of its own.
        var created = await ApiTestHost.ReadJsonAsync(await _host.PostAsync("/v1/email/templates", Body(workspaceId, "Drawn", subject: ""), session.AccessToken));
        Assert.Equal("Drawn", created.GetProperty("subject").GetString());
        var id = Id(created);

        Assert.Equal(JsonValueKind.Null, (await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/email/templates/{id}/layout", session.AccessToken))).GetProperty("layout").ValueKind);
        Assert.Equal(HttpStatusCode.NoContent, (await _host.PutAsync($"/v1/email/templates/{id}/layout", layout, session.AccessToken)).StatusCode);
        var read = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/email/templates/{id}/layout", session.AccessToken));
        Assert.Equal(1104, read.GetProperty("layout").GetProperty("frame").GetProperty("width").GetInt32());

        var copy = await ApiTestHost.ReadJsonAsync(await _host.PostAsync($"/v1/email/templates/{id}/duplicate", null, session.AccessToken));
        var copied = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/email/templates/{Id(copy)}/layout", session.AccessToken));
        Assert.Equal(1500, copied.GetProperty("layout").GetProperty("frame").GetProperty("height").GetInt32());

        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/email/templates/{id}/layout", other.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _host.PutAsync($"/v1/email/templates/{id}/layout", layout, other.AccessToken)).StatusCode);
        var notAnObject = await _host.PutAsync($"/v1/email/templates/{id}/layout", new { layout = new[] { 1 } }, session.AccessToken);
        Assert.Equal(HttpStatusCode.BadRequest, notAnObject.StatusCode);
    }

    [Fact]
    public async Task TheTableKeepsItsOwnRules()
    {
        var (session, workspaceId) = await OrganizationAsync();
        await using var owner = await _host.Database.OpenOwnerAsync();
        const string insert =
            "INSERT INTO email_templates (agency_id, workspace_id, name, subject, preview_text, body_doc) VALUES (@a, @w, @name, @subject, @preview, @doc::jsonb)";

        foreach (var (name, subject, preview, doc) in new[]
                 {
                     (" padded", "S", "", "{}"), ("N", "line\nbreak", "", "{}"), ("N", "S", new string('p', 151), "{}"), ("N", "S", "", "[]")
                 })
        {
            var failure = await Assert.ThrowsAsync<PostgresException>(() =>
                owner.ExecuteAsync(insert, new { a = session.AgencyId, w = workspaceId, name, subject, preview, doc }));
            Assert.Equal(PostgresErrorCodes.CheckViolation, failure.SqlState);
        }

        Assert.True(await owner.QuerySingleAsync<bool>(
            "SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE relname = 'email_templates'"));
        await using var anonymous = await _host.Database.OpenAppAsync();
        Assert.Empty(await anonymous.QueryAsync("SELECT id FROM email_templates"));
    }
}
