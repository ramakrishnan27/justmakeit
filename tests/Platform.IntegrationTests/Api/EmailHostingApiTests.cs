using System.Net;
using System.Text.Json;
using Dapper;
using Npgsql;
using Platform.Helpers.Constants;
using Platform.Helpers.Utilities;
using Platform.Infrastructure.Data;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// Email hosting (018_email_hosting.sql) end to end, connecting as <c>app_user</c> as in production: add, change, delete and the one
/// default per product or client, the password stored only encrypted and never answered, the Email platform having to be enabled,
/// and no organization able to read or touch another's settings.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class EmailHostingApiTests(PostgresFixture postgres) : IAsyncLifetime
{
    private const string Password = "s3cret-Mail-Pass";

    private ApiTestHost _host = null!;

    public async Task InitializeAsync()
    {
        DapperConfiguration.Configure();
        _host = await ApiTestHost.StartWithDatabaseAsync(
            postgres, (settings, _) => settings["Email:EncryptionKey"] = TokenGenerator.Create(48));
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task OwnerExecuteAsync(string sql, object? parameters = null)
    {
        await using var owner = await _host.Database.OpenOwnerAsync();
        await owner.ExecuteAsync(sql, parameters);
    }

    private async Task<T> OwnerQueryAsync<T>(string sql, object? parameters = null)
    {
        await using var owner = await _host.Database.OpenOwnerAsync();
        return await owner.QuerySingleAsync<T>(sql, parameters);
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

    private static object Body(Guid workspaceId, string name = "Main", string host = "smtp.example.com", string? password = Password, bool isDefault = false) =>
        new
        {
            workspaceId,
            name,
            host,
            port = 587,
            security = "starttls",
            username = "mailer@example.com",
            password,
            fromName = "Northwind",
            fromEmail = "news@example.com",
            replyTo = (string?)null,
            isDefault
        };

    private async Task<Guid> AddAsync(Session session, Guid workspaceId, string name, bool isDefault = false)
    {
        var response = await _host.PostAsync("/v1/email/hosting", Body(workspaceId, name, isDefault: isDefault), session.AccessToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ApiTestHost.ReadJsonAsync(response)).GetProperty("id").GetGuid();
    }

    private async Task<JsonElement> ListAsync(Session session, Guid workspaceId) =>
        await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/email/hosting?workspaceId={workspaceId}", session.AccessToken));

    private async Task<string[]> NamesAndDefaultAsync(Session session, Guid workspaceId) =>
        [.. (await ListAsync(session, workspaceId)).GetProperty("items").EnumerateArray()
            .Select(item => item.GetProperty("name").GetString() + (item.GetProperty("isDefault").GetBoolean() ? "*" : string.Empty))];

    private static async Task<string> CodeAsync(HttpResponseMessage response) =>
        (await ApiTestHost.ReadJsonAsync(response)).GetProperty("code").GetString()!;

    [Theory]
    [InlineData("company")]
    [InlineData("agency")]
    [InlineData("creator")]
    public async Task TheOwnerOfAnOrganization_AddsOne_AndThePasswordNeverComesBack(string model)
    {
        var (session, workspaceId) = await OrganizationAsync(model);

        var created = await _host.PostAsync("/v1/email/hosting", Body(workspaceId), session.AccessToken);

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.DoesNotContain(Password, await created.Content.ReadAsStringAsync());
        var list = await ListAsync(session, workspaceId);
        Assert.True(list.GetProperty("emailEnabled").GetBoolean());
        Assert.True(list.GetProperty("passwordStorageReady").GetBoolean());
        Assert.DoesNotContain("password\":", list.GetProperty("items").GetRawText(), StringComparison.OrdinalIgnoreCase);

        var stored = await OwnerQueryAsync<byte[]>("SELECT password_encrypted FROM email_hosting_configs WHERE workspace_id = @workspaceId", new { workspaceId });
        Assert.DoesNotContain(Password, System.Text.Encoding.UTF8.GetString(stored));
    }

    [Fact]
    public async Task ThereIsAlwaysExactlyOneDefault()
    {
        var (session, workspaceId) = await OrganizationAsync();

        var first = await AddAsync(session, workspaceId, "Alpha");
        var second = await AddAsync(session, workspaceId, "Beta");
        Assert.Equal(["Alpha*", "Beta"], await NamesAndDefaultAsync(session, workspaceId));

        // Saying "default" moves it; saying "not default" about the default changes nothing.
        var moved = await _host.PutAsync($"/v1/email/hosting/{second}", Body(workspaceId, "Beta", password: null, isDefault: true), session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        Assert.Equal(["Beta*", "Alpha"], await NamesAndDefaultAsync(session, workspaceId));
        await _host.PutAsync($"/v1/email/hosting/{second}", Body(workspaceId, "Beta", password: null), session.AccessToken);
        Assert.Equal(["Beta*", "Alpha"], await NamesAndDefaultAsync(session, workspaceId));

        // Deleting the default hands it to the oldest that is left.
        await AddAsync(session, workspaceId, "Gamma");
        Assert.Equal(HttpStatusCode.NoContent, (await _host.DeleteAsync($"/v1/email/hosting/{second}", session.AccessToken)).StatusCode);
        Assert.Equal(["Alpha*", "Gamma"], await NamesAndDefaultAsync(session, workspaceId));

        await _host.DeleteAsync($"/v1/email/hosting/{first}", session.AccessToken);
        Assert.Equal(["Gamma*"], await NamesAndDefaultAsync(session, workspaceId));
    }

    [Fact]
    public async Task ManyAddedAtOnce_StillLeaveOneDefault()
    {
        var (session, workspaceId) = await OrganizationAsync();

        await Task.WhenAll(Enumerable.Range(1, 8).Select(n => AddAsync(session, workspaceId, $"Config {n}", isDefault: true)));

        Assert.Equal(1, await OwnerQueryAsync<long>(
            "SELECT count(*) FROM email_hosting_configs WHERE workspace_id = @workspaceId AND is_default", new { workspaceId }));
    }

    [Fact]
    public async Task ANameIsUsedOncePerWorkspace_WhateverTheLetterCase()
    {
        var (session, workspaceId) = await OrganizationAsync();
        await AddAsync(session, workspaceId, "Main");
        var other = await AddAsync(session, workspaceId, "Other");

        var again = await _host.PostAsync("/v1/email/hosting", Body(workspaceId, "MAIN"), session.AccessToken);
        var renamed = await _host.PutAsync($"/v1/email/hosting/{other}", Body(workspaceId, "main", password: null, isDefault: true), session.AccessToken);

        Assert.Equal("email_host_exists", await CodeAsync(again));
        Assert.Equal("email_host_exists", await CodeAsync(renamed));
        // The refused change did not take the default away either.
        Assert.Equal(["Main*", "Other"], await NamesAndDefaultAsync(session, workspaceId));
    }

    [Fact]
    public async Task ChangingTheServer_NeedsThePasswordAgain()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var id = await AddAsync(session, workspaceId, "Main");
        var before = await OwnerQueryAsync<byte[]>("SELECT password_encrypted FROM email_hosting_configs WHERE id = @id", new { id });

        var refused = await _host.PutAsync($"/v1/email/hosting/{id}", Body(workspaceId, host: "smtp.other.example", password: null), session.AccessToken);
        var kept = await _host.PutAsync($"/v1/email/hosting/{id}", Body(workspaceId, name: "Renamed", password: null), session.AccessToken);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal(HttpStatusCode.OK, kept.StatusCode);
        Assert.Equal(before, await OwnerQueryAsync<byte[]>("SELECT password_encrypted FROM email_hosting_configs WHERE id = @id", new { id }));
        Assert.Equal("smtp.example.com", await OwnerQueryAsync<string>("SELECT smtp_host FROM email_hosting_configs WHERE id = @id", new { id }));

        var moved = await _host.PutAsync($"/v1/email/hosting/{id}", Body(workspaceId, host: "smtp.other.example", password: "new-One-123"), session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, moved.StatusCode);
        Assert.NotEqual(before, await OwnerQueryAsync<byte[]>("SELECT password_encrypted FROM email_hosting_configs WHERE id = @id", new { id }));
    }

    [Fact]
    public async Task WithoutTheEmailPlatform_NothingCanBeSaved_ButWhatIsThereCanBeReadAndDeleted()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var id = await AddAsync(session, workspaceId, "Main");
        await OwnerExecuteAsync("DELETE FROM organization_channels WHERE agency_id = @agencyId", new { agencyId = session.AgencyId });

        var added = await _host.PostAsync("/v1/email/hosting", Body(workspaceId, "Second"), session.AccessToken);
        var changed = await _host.PutAsync($"/v1/email/hosting/{id}", Body(workspaceId, password: null), session.AccessToken);
        var list = await ListAsync(session, workspaceId);

        Assert.Equal("platform_not_enabled", await CodeAsync(added));
        Assert.Equal("platform_not_enabled", await CodeAsync(changed));
        Assert.False(list.GetProperty("emailEnabled").GetBoolean());
        Assert.Equal(1, list.GetProperty("items").GetArrayLength());
        Assert.Equal(HttpStatusCode.NoContent, (await _host.DeleteAsync($"/v1/email/hosting/{id}", session.AccessToken)).StatusCode);
    }

    [Fact]
    public async Task AnotherOrganization_SeesNothingAndChangesNothing()
    {
        var (owner, workspaceId) = await OrganizationAsync();
        var id = await AddAsync(owner, workspaceId, "Main");
        var (stranger, theirWorkspace) = await OrganizationAsync("agency");

        var listed = await _host.GetAsync($"/v1/email/hosting?workspaceId={workspaceId}", stranger.AccessToken);
        var added = await _host.PostAsync("/v1/email/hosting", Body(workspaceId, "Sneaky"), stranger.AccessToken);
        var changed = await _host.PutAsync($"/v1/email/hosting/{id}", Body(theirWorkspace), stranger.AccessToken);
        var deleted = await _host.DeleteAsync($"/v1/email/hosting/{id}", stranger.AccessToken);

        Assert.Equal("workspace_not_found", await CodeAsync(listed));
        Assert.Equal("workspace_not_found", await CodeAsync(added));
        Assert.Equal("email_host_not_found", await CodeAsync(changed));
        Assert.Equal("email_host_not_found", await CodeAsync(deleted));
        Assert.Equal(["Main*"], await NamesAndDefaultAsync(owner, workspaceId));

        // Row-level security says the same below the application.
        await using var asStranger = new NpgsqlConnection(_host.Database.AppConnectionString);
        await asStranger.OpenAsync();
        await asStranger.ExecuteAsync(
            "SELECT set_config('app.agency_id', @agency, false), set_config('app.user_id', @user, false)",
            new { agency = stranger.AgencyId.ToString(), user = stranger.UserId.ToString() });
        Assert.Equal(0, await asStranger.ExecuteScalarAsync<long>("SELECT count(*) FROM email_hosting_configs"));
        Assert.Equal(0, await asStranger.ExecuteAsync("DELETE FROM email_hosting_configs"));
        await Assert.ThrowsAsync<PostgresException>(() => asStranger.ExecuteAsync(
            """
            INSERT INTO email_hosting_configs
                (agency_id, workspace_id, name, smtp_host, smtp_port, security, username, password_encrypted, from_name, from_email)
            VALUES (@agencyId, @workspaceId, 'x', 'h', 25, 'starttls', 'u', decode(repeat('00', 30), 'hex'), 'f', 'a@b.co')
            """,
            new { agencyId = owner.AgencyId, workspaceId }));
    }

    [Fact]
    public async Task ADeletedWorkspace_HidesItsSettings_AndRestoreBringsThemBack()
    {
        var (session, _) = await OrganizationAsync();
        var second = (await ApiTestHost.ReadJsonAsync(await _host.PostAsync("/v1/workspaces", new { name = "Second" }, session.AccessToken)))
            .GetProperty("id").GetGuid();
        var id = await AddAsync(session, second, "Main");

        await _host.DeleteAsync($"/v1/workspaces/{second}", session.AccessToken);

        Assert.Equal("workspace_not_found", await CodeAsync(await _host.GetAsync($"/v1/email/hosting?workspaceId={second}", session.AccessToken)));
        Assert.Equal("email_host_not_found", await CodeAsync(await _host.DeleteAsync($"/v1/email/hosting/{id}", session.AccessToken)));

        await _host.PostAsync($"/v1/workspaces/{second}/restore", null, session.AccessToken);
        Assert.Equal(["Main*"], await NamesAndDefaultAsync(session, second));
    }

    [Fact]
    public async Task Testing_OpensTheStoredPassword_KeepsOffPrivateNetworks_AndStaysInsideTheOrganization()
    {
        var (session, workspaceId) = await OrganizationAsync();
        // This machine: refused before anything is connected to, so the test needs no mail server and no network.
        var created = await _host.PostAsync("/v1/email/hosting", Body(workspaceId, host: "localhost"), session.AccessToken);
        var id = (await ApiTestHost.ReadJsonAsync(created)).GetProperty("id").GetGuid();
        var (stranger, _) = await OrganizationAsync("agency");

        var tested = await _host.PostAsync($"/v1/email/hosting/{id}/test", new { to = "someone@example.org" }, session.AccessToken);
        var theirs = await _host.PostAsync($"/v1/email/hosting/{id}/test", new { to = "someone@example.org" }, stranger.AccessToken);
        var bad = await _host.PostAsync($"/v1/email/hosting/{id}/test", new { to = "nope" }, session.AccessToken);

        Assert.Equal(HttpStatusCode.OK, tested.StatusCode);
        var answer = await ApiTestHost.ReadJsonAsync(tested);
        Assert.False(answer.GetProperty("sent").GetBoolean());
        Assert.Equal("host_not_allowed", answer.GetProperty("failure").GetString());
        Assert.Equal("email_host_not_found", await CodeAsync(theirs));
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
    }

    [Theory]
    [InlineData(OrganizationRole.MarketingManager)]
    [InlineData(OrganizationRole.ContentWriter)]
    [InlineData(OrganizationRole.ClientManager)]
    public async Task OtherRoles_AreRefused(OrganizationRole role)
    {
        var (session, workspaceId) = await OrganizationAsync("agency");
        var token = _host.Factory.CreateAccessToken(session.UserId, session.AgencyId, role);

        var response = await _host.GetAsync($"/v1/email/hosting?workspaceId={workspaceId}", token);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }
}
