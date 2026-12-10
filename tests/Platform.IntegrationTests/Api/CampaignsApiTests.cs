using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Dapper;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Platform.Email.Repositories;
using Platform.Helpers.Utilities;
using Platform.Infrastructure.Data;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// Contacts and campaigns (020_campaigns.sql) end to end, connecting as <c>app_user</c> as in production: the upload and its upsert,
/// who an audience reaches, scheduling, no organization able to read or touch another's rows, and a deleted product taking its
/// scheduled campaigns back to draft. Written, run only where <c>PLATFORM_TEST_POSTGRES</c> names a server.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class CampaignsApiTests(PostgresFixture postgres) : IAsyncLifetime
{
    private const string Header = "Customer Name,Customer Email,Mobile Number,Location,Product Name,Client Name,Status\n";

    // The last one has a name and no email address: a contact, but nobody's recipient.
    private const string Customers = Header +
        "Asha,asha@example.com,9876543210,Chennai,Pro,Acme,active\n" +
        "Bala,bala@example.com,9876543211,Madurai,Basic,Acme,active\n" +
        "Esha,esha@example.com,9876543212,Salem,Pro,Acme,unsubscribed\n" +
        "Nameonly,,,Salem,,,\n";

    private ApiTestHost _host = null!;

    public async Task InitializeAsync()
    {
        DapperConfiguration.Configure();
        // What scheduling asks of the server. The sender itself stays off (ApiHostFactory).
        _host = await ApiTestHost.StartWithDatabaseAsync(postgres, (settings, _) =>
        {
            settings["Email:EncryptionKey"] = TokenGenerator.Create(48);
            settings["Email:PublicBaseUrl"] = "https://mail.example.com";
        });
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    private async Task<(Session Session, Guid WorkspaceId)> OrganizationAsync(string model = "company")
    {
        var session = await _host.RegisterAsync(businessModel: model);
        await using (var owner = await _host.Database.OpenOwnerAsync())
        {
            await owner.ExecuteAsync(
                "INSERT INTO organization_channels (agency_id, channel_id) SELECT @agencyId, id FROM channels WHERE icon_key = 'email'",
                new { agencyId = session.AgencyId });
        }

        var workspaces = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/workspaces", session.AccessToken));
        var workspaceId = workspaces[0].GetProperty("id").GetGuid();

        // A product or client needs a default email hosting before a campaign of it can be scheduled. Its password is never opened here.
        await using (var owner = await _host.Database.OpenOwnerAsync())
        {
            await owner.ExecuteAsync(
                """
                INSERT INTO email_hosting_configs
                    (id, agency_id, workspace_id, name, smtp_host, smtp_port, security, username, password_encrypted, from_name, from_email, is_default)
                VALUES (gen_random_uuid(), @agencyId, @workspaceId, 'Main', 'smtp.example.com', 465, 'ssltls', 'news@example.com',
                        decode('00', 'hex'), 'News', 'news@example.com', true)
                """,
                new { agencyId = session.AgencyId, workspaceId });
        }

        return (session, workspaceId);
    }

    private async Task<JsonElement> UploadAsync(Session session, Guid workspaceId, string csv)
    {
        using var form = new MultipartFormDataContent
        {
            { new StringContent(workspaceId.ToString()), "workspaceId" }
        };
        var file = new ByteArrayContent(Encoding.UTF8.GetBytes(csv));
        file.Headers.ContentType = new MediaTypeHeaderValue("text/csv");
        form.Add(file, "file", "customers.csv");

        using var request = new HttpRequestMessage(HttpMethod.Post, "/v1/contacts/import") { Content = form };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", session.AccessToken);
        var response = await _host.Client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await ApiTestHost.ReadJsonAsync(response);
    }

    private static object Body(Guid workspaceId, object? audience = null, object? expectedUpdatedAt = null) => new
    {
        workspaceId,
        channel = "email",
        name = "March update",
        subject = "New features",
        bodyDoc = new { type = "doc", content = new object[] { new { type = "paragraph", content = new object[] { new { type = "text", text = "Hello" } } } } },
        audience,
        expectedUpdatedAt
    };

    private async Task<JsonElement> AddAsync(Session session, Guid workspaceId, object? audience = null)
    {
        var response = await _host.PostAsync("/v1/campaigns", Body(workspaceId, audience), session.AccessToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await ApiTestHost.ReadJsonAsync(response);
    }

    [Theory]
    [InlineData("company")]
    [InlineData("agency")]
    public async Task ContactsAreUploadedAndUpdatedByEmailOrByNameAndMobile_AndAnUnsubscribedOneStaysSo(string model)
    {
        var (session, workspaceId) = await OrganizationAsync(model);

        var first = await UploadAsync(session, workspaceId, Customers);
        var second = await UploadAsync(
            session, workspaceId, Header + "Esha,esha@example.com,,,,,active\nNAMEONLY,,,Erode,,,\n");
        var list = await ApiTestHost.ReadJsonAsync(
            await _host.GetAsync($"/v1/contacts?workspaceId={workspaceId}&search=esha", session.AccessToken));
        var nameOnly = await ApiTestHost.ReadJsonAsync(
            await _host.GetAsync($"/v1/contacts?workspaceId={workspaceId}&search=nameonly", session.AccessToken));

        Assert.Equal(4, first.GetProperty("added").GetInt32());
        Assert.Equal(0, second.GetProperty("added").GetInt32());
        Assert.Equal(2, second.GetProperty("updated").GetInt32());
        Assert.Equal("unsubscribed", list.GetProperty("items")[0].GetProperty("status").GetString());
        // An empty cell kept what was stored; a filled one changed it.
        Assert.Equal("9876543212", list.GetProperty("items")[0].GetProperty("mobile").GetString());
        Assert.Equal("Erode", nameOnly.GetProperty("items")[0].GetProperty("location").GetString());
        Assert.Equal("", nameOnly.GetProperty("items")[0].GetProperty("email").GetString());
    }

    [Fact]
    public async Task AnAudienceReachesEachActiveAddressOnce_AndNeverAnUnsubscribedOne()
    {
        var (session, workspaceId) = await OrganizationAsync();
        await UploadAsync(session, workspaceId, Customers);

        var everyone = await AddAsync(session, workspaceId);
        var chennai = await AddAsync(session, workspaceId, new { locations = new[] { "chennai" } });
        var salem = await AddAsync(session, workspaceId, new { locations = new[] { "Salem" } });

        Assert.Equal(2, everyone.GetProperty("recipients").GetInt32());
        Assert.Equal(1, chennai.GetProperty("recipients").GetInt32());
        Assert.Equal(0, salem.GetProperty("recipients").GetInt32());
    }

    [Fact]
    public async Task AnotherOrganizationSeesAndTouchesNothing()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync("agency");
        await UploadAsync(session, workspaceId, Customers);
        var id = (await AddAsync(session, workspaceId)).GetProperty("id").GetGuid();

        var list = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/campaigns", other.AccessToken));

        Assert.Equal(0, list.GetProperty("totalCount").GetInt32());
        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/campaigns/{id}", other.AccessToken)).StatusCode);
        Assert.Equal(
            HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/contacts?workspaceId={workspaceId}", other.AccessToken)).StatusCode);

        await using var app = await _host.Database.OpenAppAsync();
        Assert.Equal(0, await DbTestSupport.CountAsync(app, "campaigns"));
        Assert.Equal(0, await DbTestSupport.CountAsync(app, "contacts"));
    }

    [Fact]
    public async Task DeletingAProductTakesItsScheduledCampaignsBackToDraft()
    {
        var (session, workspaceId) = await OrganizationAsync();
        await _host.PostAsync("/v1/workspaces", new { name = "Second" }, session.AccessToken);
        await UploadAsync(session, workspaceId, Customers);
        var created = await AddAsync(session, workspaceId);
        var id = created.GetProperty("id").GetGuid();
        var scheduled = await _host.PostAsync(
            $"/v1/campaigns/{id}/schedule",
            new { scheduledAt = DateTimeOffset.UtcNow.AddHours(1), expectedUpdatedAt = created.GetProperty("updatedAt").GetString() },
            session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, scheduled.StatusCode);

        await _host.DeleteAsync($"/v1/workspaces/{workspaceId}", session.AccessToken);

        await using var owner = await _host.Database.OpenOwnerAsync();
        Assert.Equal("draft", await owner.ExecuteScalarAsync<string>("SELECT status FROM campaigns WHERE id = @id", new { id }));
        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/campaigns/{id}", session.AccessToken)).StatusCode);
    }

    private static object Person(Guid? workspaceId, string name = "Mala", object? expectedUpdatedAt = null) => new
    {
        workspaceId,
        name,
        email = "mala@example.com",
        mobile = "9876543299",
        location = "Chennai",
        productName = "Pro",
        clientName = "Acme",
        status = "active",
        expectedUpdatedAt
    };

    [Fact]
    public async Task OneContactIsAddedAndEdited_WithAnEmailOfItsOwn_ByItsOwnOrganizationOnly()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync("agency");

        var added = await _host.PostAsync("/v1/contacts", Person(workspaceId), session.AccessToken);
        var again = await _host.PostAsync("/v1/contacts", Person(workspaceId), session.AccessToken);
        var elsewhere = await _host.PostAsync("/v1/contacts", Person(workspaceId, "Other"), other.AccessToken);
        var contact = await ApiTestHost.ReadJsonAsync(added);
        var id = contact.GetProperty("id").GetGuid();
        var loaded = contact.GetProperty("updatedAt").GetString();
        var edited = await _host.PutAsync($"/v1/contacts/{id}", Person(null, "Mala R", loaded), session.AccessToken);
        var stale = await _host.PutAsync($"/v1/contacts/{id}", Person(null, "Old", loaded), session.AccessToken);
        var foreign = await _host.PutAsync($"/v1/contacts/{id}", Person(null, "Theirs", loaded), other.AccessToken);

        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, elsewhere.StatusCode);
        Assert.Equal("Mala R", (await ApiTestHost.ReadJsonAsync(edited)).GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
    }

    [Fact]
    public async Task AContactNeedsOnlyAName()
    {
        var (session, workspaceId) = await OrganizationAsync();

        var first = await _host.PostAsync("/v1/contacts", new { workspaceId, name = "Mala" }, session.AccessToken);
        var second = await _host.PostAsync("/v1/contacts", new { workspaceId, name = "Mala" }, session.AccessToken);
        var contact = await ApiTestHost.ReadJsonAsync(first);

        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        // Without an email address two people may share a name.
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);
        Assert.Equal("active", contact.GetProperty("status").GetString());
        Assert.Equal("", contact.GetProperty("email").GetString());
        Assert.Equal(0, (await AddAsync(session, workspaceId)).GetProperty("recipients").GetInt32());
    }

    [Fact]
    public async Task TheCalendarShowsAndMovesACampaign_ForItsOwnOrganizationOnly()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync("agency");
        await UploadAsync(session, workspaceId, Customers);
        var created = await AddAsync(session, workspaceId);
        var id = created.GetProperty("id").GetGuid();
        var first = DateTimeOffset.UtcNow.AddDays(2);
        var later = DateTimeOffset.UtcNow.AddDays(3);
        var range = $"/v1/campaigns/calendar?from={Uri.EscapeDataString(DateTimeOffset.UtcNow.ToString("O"))}" +
            $"&to={Uri.EscapeDataString(DateTimeOffset.UtcNow.AddDays(30).ToString("O"))}";

        // A draft with no time is not on the calendar; planning it puts it there, still a draft.
        var before = await ApiTestHost.ReadJsonAsync(await _host.GetAsync(range, session.AccessToken));
        var planned = await _host.PutAsync($"/v1/campaigns/{id}/planned-date", new { scheduledAt = first }, session.AccessToken);
        var foreign = await _host.PutAsync($"/v1/campaigns/{id}/planned-date", new { scheduledAt = later }, other.AccessToken);
        var tooSoon = await _host.PutAsync($"/v1/campaigns/{id}/scheduled-time", new { scheduledAt = later }, session.AccessToken);

        Assert.Equal(0, before.GetProperty("items").GetArrayLength());
        Assert.Equal(HttpStatusCode.NoContent, planned.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, tooSoon.StatusCode);

        var loaded = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/campaigns/{id}", session.AccessToken));
        await _host.PostAsync(
            $"/v1/campaigns/{id}/schedule",
            new { scheduledAt = first, expectedUpdatedAt = loaded.GetProperty("updatedAt").GetString() },
            session.AccessToken);
        var moved = await _host.PutAsync($"/v1/campaigns/{id}/scheduled-time", new { scheduledAt = later }, session.AccessToken);
        var mine = await ApiTestHost.ReadJsonAsync(await _host.GetAsync(range, session.AccessToken));
        var theirs = await ApiTestHost.ReadJsonAsync(await _host.GetAsync(range, other.AccessToken));

        Assert.Equal(HttpStatusCode.NoContent, moved.StatusCode);
        var item = Assert.Single(mine.GetProperty("items").EnumerateArray());
        Assert.Equal("scheduled", item.GetProperty("status").GetString());
        Assert.Equal(2, item.GetProperty("recipients").GetInt32());
        Assert.True((item.GetProperty("at").GetDateTimeOffset() - later).Duration() < TimeSpan.FromSeconds(1));
        Assert.Equal(0, theirs.GetProperty("items").GetArrayLength());
    }

    /// <summary>A scheduled campaign is edited where it stands (status and time kept); one that was sent never is.</summary>
    [Fact]
    public async Task AScheduledCampaignIsEditedInPlace_AndASentOneNever()
    {
        var (session, workspaceId) = await OrganizationAsync();
        await UploadAsync(session, workspaceId, Customers);
        var id = (await AddAsync(session, workspaceId)).GetProperty("id").GetGuid();
        var at = DateTimeOffset.UtcNow.AddDays(2);
        async Task<JsonElement> LoadAsync() => await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/campaigns/{id}", session.AccessToken));

        await _host.PostAsync(
            $"/v1/campaigns/{id}/schedule", new { scheduledAt = at, expectedUpdatedAt = (await LoadAsync()).GetProperty("updatedAt").GetString() },
            session.AccessToken);
        var scheduled = await LoadAsync();
        Assert.Equal("scheduled", scheduled.GetProperty("status").GetString());

        var richDoc = new
        {
            type = "doc",
            content = new object[]
            {
                new
                {
                    type = "paragraph",
                    attrs = new { textAlign = "center" },
                    content = new object[]
                    {
                        new { type = "text", text = "Hello", marks = new object[] { new { type = "textColor", attrs = new { color = "#b91c1c" } } } }
                    }
                },
                new { type = "emailButton", attrs = new { label = "Shop", href = "https://shop.example.com/a" } }
            }
        };
        var edited = await _host.PutAsync(
            $"/v1/campaigns/{id}",
            new
            {
                workspaceId,
                channel = "email",
                name = "Renamed",
                subject = "New features",
                bodyDoc = richDoc,
                expectedUpdatedAt = scheduled.GetProperty("updatedAt").GetString()
            },
            session.AccessToken);
        Assert.Equal(HttpStatusCode.OK, edited.StatusCode);
        var after = await LoadAsync();
        Assert.Equal("scheduled", after.GetProperty("status").GetString());
        Assert.Equal("Renamed", after.GetProperty("name").GetString());
        Assert.True((after.GetProperty("scheduledAt").GetDateTimeOffset() - at).Duration() < TimeSpan.FromSeconds(1));
        Assert.Contains("Shop: https://shop.example.com/a", after.GetProperty("bodyText").GetString());

        // A colour outside the list is refused, whatever the editor offers.
        var refused = await _host.PutAsync(
            $"/v1/campaigns/{id}",
            new
            {
                workspaceId,
                channel = "email",
                name = "Renamed",
                subject = "New features",
                bodyDoc = new
                {
                    type = "doc",
                    content = new object[]
                    {
                        new
                        {
                            type = "paragraph",
                            content = new object[]
                            {
                                new { type = "text", text = "x", marks = new object[] { new { type = "textColor", attrs = new { color = "red" } } } }
                            }
                        }
                    }
                },
                expectedUpdatedAt = after.GetProperty("updatedAt").GetString()
            },
            session.AccessToken);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);

        await using (var owner = await _host.Database.OpenOwnerAsync())
        {
            await owner.ExecuteAsync("UPDATE campaigns SET status = 'sent' WHERE id = @id", new { id });
        }

        var sent = await LoadAsync();
        var never = await _host.PutAsync(
            $"/v1/campaigns/{id}", Body(workspaceId, null, sent.GetProperty("updatedAt").GetString()), session.AccessToken);
        Assert.Equal(HttpStatusCode.Conflict, never.StatusCode);
    }

    /// <summary>021_email_sending.sql: the claim across organizations, each organization's rows only, and an unsubscribe that stays.</summary>
    [Fact]
    public async Task SendingRecordsAreEachOrganizationsOwn_AndAnUnsubscribeCannotBeRemoved()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync();
        await UploadAsync(session, workspaceId, Customers);
        var id = (await AddAsync(session, workspaceId)).GetProperty("id").GetGuid();
        await using var owner = await _host.Database.OpenOwnerAsync();
        await owner.ExecuteAsync("UPDATE campaigns SET status = 'scheduled', scheduled_at = now() WHERE id = @id", new { id });

        var repository = new CampaignSendRepository(_host.Factory.Services.CreateScope().ServiceProvider.GetRequiredService<IDbConnectionFactory>());
        var claimed = Assert.Single(await repository.ClaimAsync(10, 60, default));
        Assert.Equal((session.AgencyId, id, true), (claimed.AgencyId, claimed.CampaignId, claimed.EmailEnabled));
        Assert.Null(await repository.LoadAsync(other.AgencyId, id, default));
        await repository.PrepareAsync(session.AgencyId, id, default);
        await repository.PrepareAsync(session.AgencyId, id, default);
        Assert.Null(await repository.ClaimDeliveryAsync(other.AgencyId, id, default));

        var delivery = await repository.ClaimDeliveryAsync(session.AgencyId, id, default);
        Assert.NotNull(delivery);
        await repository.MarkSentAsync(session.AgencyId, id, delivery.Id, default);
        Assert.False(await repository.UnsubscribeAsync(other.AgencyId, delivery.Id, default));
        Assert.True(await repository.UnsubscribeAsync(session.AgencyId, delivery.Id, default));
        Assert.True(await repository.UnsubscribeAsync(session.AgencyId, delivery.Id, default));

        // Two addresses were reached by the audience; one of them has now unsubscribed.
        Assert.Equal(2L, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM campaign_deliveries WHERE campaign_id = @id", new { id }));
        Assert.Equal(1L, await owner.ExecuteScalarAsync<long>("SELECT count(*) FROM email_suppressions"));
        Assert.Equal(1, (await AddAsync(session, workspaceId)).GetProperty("recipients").GetInt32());

        await using var app = await _host.Factory.Services.CreateScope().ServiceProvider.GetRequiredService<IDbConnectionFactory>()
            .OpenAsync(session.AgencyId, session.UserId, default);
        var refused = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteAsync("DELETE FROM email_suppressions"));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
    }

    /// <summary>023_email_tracking.sql: links and events are each organization's own, and the log reads them.</summary>
    [Fact]
    public async Task OpensAndClicksAreInTheLog_OfTheirOwnOrganizationOnly()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync();
        await UploadAsync(session, workspaceId, Customers);
        var id = (await AddAsync(session, workspaceId)).GetProperty("id").GetGuid();
        await using var owner = await _host.Database.OpenOwnerAsync();
        await owner.ExecuteAsync("UPDATE campaigns SET status = 'scheduled', scheduled_at = now() WHERE id = @id", new { id });

        var repository = new CampaignSendRepository(_host.Factory.Services.CreateScope().ServiceProvider.GetRequiredService<IDbConnectionFactory>());
        await repository.ClaimAsync(10, 60, default);
        await repository.PrepareAsync(session.AgencyId, id, default);
        var delivery = await repository.ClaimDeliveryAsync(session.AgencyId, id, default);
        Assert.NotNull(delivery);
        string[] urls = ["https://shop.example.com/a"];
        var links = await repository.EnsureLinksAsync(session.AgencyId, id, workspaceId, urls, default);
        Assert.Equal(links, await repository.EnsureLinksAsync(session.AgencyId, id, workspaceId, urls, default));
        await repository.MarkTrackedAsync(session.AgencyId, delivery.Id, default);
        await repository.MarkTrackedAsync(session.AgencyId, delivery.Id, default);
        await repository.MarkSentAsync(session.AgencyId, id, delivery.Id, default);

        await repository.RecordOpenAsync(session.AgencyId, delivery.Id, default);
        await repository.RecordOpenAsync(other.AgencyId, delivery.Id, default);
        Assert.Null(await repository.FollowAsync(other.AgencyId, delivery.Id, links[urls[0]], default));
        Assert.Equal(urls[0], await repository.FollowAsync(session.AgencyId, delivery.Id, links[urls[0]], default));

        var log = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/campaigns/{id}/log?activity=opened", session.AccessToken));
        var summary = log.GetProperty("summary");
        Assert.Equal((1, 1, 1), (summary.GetProperty("tracked").GetInt32(), summary.GetProperty("opened").GetInt32(), summary.GetProperty("clicked").GetInt32()));
        var item = Assert.Single(log.GetProperty("items").EnumerateArray());
        Assert.Equal((1, 1), (item.GetProperty("opens").GetInt32(), item.GetProperty("clicks").GetInt32()));
        Assert.Equal(1, log.GetProperty("links")[0].GetProperty("clicks").GetInt32());
        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/campaigns/{id}/log", other.AccessToken)).StatusCode);

        // The list and the single read carry the same counts, so the numbers on the page cannot disagree with the log.
        var listed = await ApiTestHost.ReadJsonAsync(await _host.GetAsync("/v1/campaigns", session.AccessToken));
        var send = listed.GetProperty("items").EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == id).GetProperty("send");
        Assert.Equal((1, 1, 1), (send.GetProperty("tracked").GetInt32(), send.GetProperty("opened").GetInt32(), send.GetProperty("clicked").GetInt32()));
        var single = (await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/campaigns/{id}", session.AccessToken))).GetProperty("send");
        Assert.Equal((1, 1, 1), (single.GetProperty("tracked").GetInt32(), single.GetProperty("opened").GetInt32(), single.GetProperty("clicked").GetInt32()));

        await using var app = await _host.Factory.Services.CreateScope().ServiceProvider.GetRequiredService<IDbConnectionFactory>()
            .OpenAsync(session.AgencyId, session.UserId, default);
        var refused = await Assert.ThrowsAsync<PostgresException>(() => app.ExecuteAsync("DELETE FROM campaign_events"));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, refused.SqlState);
    }

    [Fact]
    public async Task ADrawnCampaign_KeepsItsCanvas_UntilItIsSent_AndNoOneElseCanReadIt()
    {
        var (session, workspaceId) = await OrganizationAsync();
        var (other, _) = await OrganizationAsync("agency");
        var layout = new { layout = new { frame = new { width = 1104, height = 900 }, objects = Array.Empty<object>() } };
        var created = await AddAsync(session, workspaceId);
        var id = created.GetProperty("id").GetGuid();

        Assert.Equal(HttpStatusCode.NoContent, (await _host.PutAsync($"/v1/campaigns/{id}/layout", layout, session.AccessToken)).StatusCode);
        var read = await ApiTestHost.ReadJsonAsync(await _host.GetAsync($"/v1/campaigns/{id}/layout", session.AccessToken));
        Assert.Equal(900, read.GetProperty("layout").GetProperty("frame").GetProperty("height").GetInt32());
        Assert.Equal(HttpStatusCode.NotFound, (await _host.GetAsync($"/v1/campaigns/{id}/layout", other.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _host.PutAsync($"/v1/campaigns/{id}/layout", layout, other.AccessToken)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await _host.PutAsync($"/v1/campaigns/{id}/layout", new { layout = new[] { 1 } }, session.AccessToken)).StatusCode);

        // A campaign that went out cannot have its canvas changed; the canvas can still be read.
        await using (var owner = await _host.Database.OpenOwnerAsync())
        {
            await owner.ExecuteAsync("UPDATE campaigns SET status = 'sent' WHERE id = @id", new { id });
        }

        var sent = await _host.PutAsync($"/v1/campaigns/{id}/layout", layout, session.AccessToken);
        Assert.Equal(HttpStatusCode.Conflict, sent.StatusCode);
        Assert.Equal("campaign_not_editable", (await ApiTestHost.ReadJsonAsync(sent)).GetProperty("code").GetString());
        Assert.Equal(HttpStatusCode.OK, (await _host.GetAsync($"/v1/campaigns/{id}/layout", session.AccessToken)).StatusCode);
    }

    [Fact]
    public async Task ACreatorHasNoCampaigns()
    {
        var session = await _host.RegisterAsync(businessModel: "creator");

        Assert.Equal(HttpStatusCode.Forbidden, (await _host.GetAsync("/v1/campaigns", session.AccessToken)).StatusCode);
    }
}
