using System.Net;
using System.Text.Json;
using Dapper;
using Platform.Infrastructure.Data;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// The content calendar over a real database, connecting as <c>app_user</c> as in production: which posts are in a span of time,
/// moving the planned date of a draft, and that no organization sees or moves another's. The publishing worker is off in the host.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class CalendarApiTests(PostgresFixture postgres) : IAsyncLifetime
{
    private ApiTestHost Host { get; set; } = null!;

    public async Task InitializeAsync()
    {
        DapperConfiguration.Configure();
        Host = await ApiTestHost.StartWithDatabaseAsync(postgres);
    }

    public async Task DisposeAsync() => await Host.DisposeAsync();

    private sealed record Member(Session Session, Guid WorkspaceId)
    {
        public string Token => Session.AccessToken;
    }

    private static readonly DateTimeOffset Start = new(DateTime.UtcNow.Date.AddDays(10), TimeSpan.Zero);

    private async Task<Member> OrganizationAsync()
    {
        var session = await Host.RegisterAsync(businessModel: "company");
        var workspaces = await ApiTestHost.ReadJsonAsync(await Host.GetAsync("/v1/workspaces", session.AccessToken));
        await using var owner = await Host.Database.OpenOwnerAsync();
        await owner.ExecuteAsync(
            "INSERT INTO organization_channels (agency_id, channel_id) SELECT @agencyId, id FROM channels WHERE name = 'Instagram' ON CONFLICT DO NOTHING",
            new { agencyId = session.AgencyId });
        return new Member(session, workspaces[0].GetProperty("id").GetGuid());
    }

    private async Task<Guid> DraftAsync(Member who, string title, DateTimeOffset? plannedAt, Guid? workspaceId = null)
    {
        var response = await Host.PostAsync("/v1/content/posts", new
        {
            workspaceId = workspaceId ?? who.WorkspaceId,
            contentType = "social_post",
            title,
            scheduledAt = plannedAt,
            platforms = new[] { new { platform = "instagram" } }
        }, who.Token);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ApiTestHost.ReadJsonAsync(response)).GetProperty("id").GetGuid();
    }

    private static string Url(DateTimeOffset from, DateTimeOffset to, Guid? workspaceId = null) =>
        $"/v1/content/calendar?from={Uri.EscapeDataString(from.ToString("O"))}&to={Uri.EscapeDataString(to.ToString("O"))}"
        + (workspaceId is { } id ? $"&workspaceId={id}" : string.Empty);

    private async Task<string[]> TitlesAsync(Member who, DateTimeOffset from, DateTimeOffset to, Guid? workspaceId = null)
    {
        var response = await Host.GetAsync(Url(from, to, workspaceId), who.Token);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await ApiTestHost.ReadJsonAsync(response);
        return body.GetProperty("items").EnumerateArray().Select(item => item.GetProperty("title").GetString()!).ToArray();
    }

    [Fact]
    public async Task ARangeHoldsThePostsDatedInIt_EarliestFirst_ItsStartIncludedAndItsEndNot()
    {
        var who = await OrganizationAsync();
        await DraftAsync(who, "later", Start.AddDays(2));
        await DraftAsync(who, "first moment", Start);
        await DraftAsync(who, "end", Start.AddDays(7));
        await DraftAsync(who, "before", Start.AddDays(-1));
        await DraftAsync(who, "no date", null);

        Assert.Equal(["first moment", "later"], await TitlesAsync(who, Start, Start.AddDays(7)));
    }

    [Fact]
    public async Task APublishedPostSitsOnWhenItWentOut_AndAnArchivedOneIsLeftOut()
    {
        var who = await OrganizationAsync();
        var published = await DraftAsync(who, "published", Start.AddDays(20));
        var archived = await DraftAsync(who, "archived", Start.AddDays(1));
        await using (var owner = await Host.Database.OpenOwnerAsync())
        {
            await owner.ExecuteAsync(
                "UPDATE content_posts SET status = 'published', published_at = @at WHERE id = @published", new { at = Start.AddDays(2), published });
            await owner.ExecuteAsync("UPDATE content_posts SET status = 'archived', archived_at = now() WHERE id = @archived", new { archived });
        }

        Assert.Equal(["published"], await TitlesAsync(who, Start, Start.AddDays(7)));
    }

    [Fact]
    public async Task OneProductCanBeAskedFor_AndADeletedOneIsLeftOut()
    {
        var who = await OrganizationAsync();
        var second = await ApiTestHost.ReadJsonAsync(await Host.PostAsync("/v1/workspaces", new { name = "Second" }, who.Token));
        var other = second.GetProperty("id").GetGuid();
        await DraftAsync(who, "of the first", Start);
        await DraftAsync(who, "of the second", Start.AddHours(1), other);

        Assert.Equal(["of the second"], await TitlesAsync(who, Start, Start.AddDays(1), other));

        await using (var owner = await Host.Database.OpenOwnerAsync())
        {
            await owner.ExecuteAsync("UPDATE workspaces SET deleted_at = now() WHERE id = @other", new { other });
        }

        Assert.Equal(["of the first"], await TitlesAsync(who, Start, Start.AddDays(1)));
    }

    [Fact]
    public async Task MovingADraft_ChangesItsDate_AndNothingElse()
    {
        var who = await OrganizationAsync();
        var id = await DraftAsync(who, "moving", Start);

        var response = await Host.PutAsync($"/v1/content/calendar/posts/{id}/planned-date", new { plannedAt = Start.AddDays(3) }, who.Token);

        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        var post = await ApiTestHost.ReadJsonAsync(await Host.GetAsync($"/v1/content/posts/{id}", who.Token));
        Assert.Equal("draft", post.GetProperty("status").GetString());
        Assert.Equal(Start.AddDays(3), post.GetProperty("scheduledAt").GetDateTimeOffset());
        Assert.Equal("pending", post.GetProperty("platforms")[0].GetProperty("publishStatus").GetString());
    }

    [Fact]
    public async Task AnotherOrganization_SeesNothing_AndCannotMoveThePost()
    {
        var owner = await OrganizationAsync();
        var stranger = await OrganizationAsync();
        var id = await DraftAsync(owner, "private", Start);

        Assert.Empty(await TitlesAsync(stranger, Start, Start.AddDays(1)));
        Assert.Empty(await TitlesAsync(stranger, Start, Start.AddDays(1), owner.WorkspaceId));
        var move = await Host.PutAsync($"/v1/content/calendar/posts/{id}/planned-date", new { plannedAt = Start.AddDays(3) }, stranger.Token);

        Assert.Equal(HttpStatusCode.NotFound, move.StatusCode);
        Assert.Equal(["private"], await TitlesAsync(owner, Start, Start.AddDays(1)));
    }
}
