using System.Net;
using System.Text.Json;
using Platform.Helpers.Constants;
using Platform.Infrastructure.Data;
using Platform.IntegrationTests.Infrastructure;

namespace Platform.IntegrationTests.Api;

/// <summary>
/// Soft delete of workspaces (017_workspace_soft_delete.sql) end to end, connecting as <c>app_user</c> as in production: the rows
/// stay, everything that belongs to a deleted workspace is left out, scheduled posts go back to draft, restore brings it all back,
/// and no organization can touch another's workspace.
/// </summary>
[Collection(PostgresCollection.Name)]
[Trait("Category", "Database")]
public sealed class WorkspaceSoftDeleteApiTests(PostgresFixture postgres) : AuthApiTestBase(postgres)
{
    private async Task<Guid> AddWorkspaceAsync(Session session, string name = "Second")
    {
        var response = await Host.PostAsync("/v1/workspaces", new { name }, session.AccessToken);
        AssertStatus(HttpStatusCode.Created, response);
        return (await ApiTestHost.ReadJsonAsync(response)).GetProperty("id").GetGuid();
    }

    private async Task<Guid[]> ListAsync(Session session, string path = "/v1/workspaces") =>
        [.. (await ApiTestHost.ReadJsonAsync(await Host.GetAsync(path, session.AccessToken)))
            .EnumerateArray().Select(w => w.GetProperty("id").GetGuid())];

    private static async Task<string> CodeAsync(HttpResponseMessage response) =>
        (await ApiTestHost.ReadJsonAsync(response)).GetProperty("code").GetString()!;

    private Task<HttpResponseMessage> DeleteAsync(Session session, Guid workspaceId) =>
        Host.DeleteAsync($"/v1/workspaces/{workspaceId}", session.AccessToken);

    private Task<HttpResponseMessage> RestoreAsync(Session session, Guid workspaceId) =>
        Host.PostAsync($"/v1/workspaces/{workspaceId}/restore", null, session.AccessToken);

    /// <summary>A post of the workspace in the given state, with one Instagram target, written as the owner.</summary>
    private async Task<Guid> PostAsync(Session session, Guid workspaceId, string status, string? targetStatus = null)
    {
        var postId = Guid.NewGuid();
        var when = status is "scheduled" or "publishing" ? "now() + interval '1 day'" : "NULL";
        var published = status == "published" ? "now()" : "NULL";
        await OwnerExecuteAsync(
            $"""
            INSERT INTO content_posts (id, agency_id, workspace_id, title, content_type, body, status, scheduled_at, published_at)
            VALUES (@postId, @agencyId, @workspaceId, 'A post', 'social_post', 'Hello', @status, {when}, {published})
            """,
            new { postId, agencyId = session.AgencyId, workspaceId, status });
        // A scheduled target needs its time, and a published one when it went out (the table's own rules).
        var target = targetStatus ?? (status == "scheduled" ? "scheduled" : "pending");
        await OwnerExecuteAsync(
            $"""
            INSERT INTO content_post_platforms (agency_id, post_id, platform, publish_status, scheduled_at, published_at)
            VALUES (@agencyId, @postId, 'instagram', @target,
                    {(target == "scheduled" ? "now() + interval '1 day'" : "NULL")}, {(target == "published" ? "now()" : "NULL")})
            """,
            new { agencyId = session.AgencyId, postId, target });
        return postId;
    }

    private Task<string> StatusOfAsync(Guid postId) =>
        OwnerQueryAsync<string>(
            "SELECT p.status || '/' || t.publish_status FROM content_posts p JOIN content_post_platforms t ON t.post_id = p.id WHERE p.id = @postId",
            new { postId });

    [Theory]
    [InlineData("company")]
    [InlineData("agency")]
    public async Task ADeletedWorkspaceLeavesTheList_KeepsItsRow_AndComesBackOnRestore(string model)
    {
        var session = await Host.RegisterAsync(businessModel: model);
        var second = await AddWorkspaceAsync(session);

        AssertStatus(HttpStatusCode.OK, await DeleteAsync(session, second));

        Assert.DoesNotContain(second, await ListAsync(session));
        Assert.Equal([second], await ListAsync(session, "/v1/workspaces/deleted"));
        Assert.Equal(1, await OwnerQueryAsync<long>(
            "SELECT count(*) FROM workspaces WHERE id = @second AND deleted_at IS NOT NULL AND deleted_by = @userId",
            new { second, userId = session.UserId }));

        AssertStatus(HttpStatusCode.NoContent, await RestoreAsync(session, second));

        Assert.Contains(second, await ListAsync(session));
        Assert.Empty(await ListAsync(session, "/v1/workspaces/deleted"));
        Assert.Equal(1, await OwnerQueryAsync<long>(
            "SELECT count(*) FROM workspaces WHERE id = @second AND deleted_at IS NULL AND deleted_by IS NULL", new { second }));
    }

    [Fact]
    public async Task ScheduledPostsGoBackToDraft_OtherPostsAreLeftAsTheyAre_AndThePreviewCountsThem()
    {
        var session = await Host.RegisterAsync();
        var second = await AddWorkspaceAsync(session);
        var scheduled = await PostAsync(session, second, "scheduled");
        var published = await PostAsync(session, second, "published", "published");
        var elsewhere = await PostAsync(session, (await ListAsync(session))[0], "scheduled");

        var preview = await ApiTestHost.ReadJsonAsync(await Host.GetAsync($"/v1/workspaces/{second}/deletion", session.AccessToken));
        var result = await ApiTestHost.ReadJsonAsync(await DeleteAsync(session, second));

        Assert.Equal(1, preview.GetProperty("scheduledPosts").GetInt32());
        Assert.Equal(0, preview.GetProperty("publishingPosts").GetInt32());
        Assert.Equal(1, result.GetProperty("unscheduledPosts").GetInt32());
        Assert.Equal("draft/pending", await StatusOfAsync(scheduled));
        Assert.Equal("published/published", await StatusOfAsync(published));
        Assert.Equal("scheduled/scheduled", await StatusOfAsync(elsewhere));

        await RestoreAsync(session, second);
        Assert.Equal("draft/pending", await StatusOfAsync(scheduled));
    }

    [Theory]
    [InlineData("publishing", "scheduled")]
    [InlineData("scheduled", "publishing")]
    public async Task AWorkspaceWithAPostBeingPublished_IsNotDeleted_AndNothingChanges(string postStatus, string targetStatus)
    {
        var session = await Host.RegisterAsync();
        var second = await AddWorkspaceAsync(session);
        var busy = await PostAsync(session, second, postStatus, targetStatus);
        var waiting = await PostAsync(session, second, "scheduled");

        var response = await DeleteAsync(session, second);

        AssertStatus(HttpStatusCode.Conflict, response);
        Assert.Equal("workspace_publishing", await CodeAsync(response));
        Assert.Contains(second, await ListAsync(session));
        Assert.Equal($"{postStatus}/{targetStatus}", await StatusOfAsync(busy));
        Assert.Equal("scheduled/scheduled", await StatusOfAsync(waiting));
    }

    [Fact]
    public async Task TheLastLiveWorkspaceStays()
    {
        var session = await Host.RegisterAsync();
        var first = (await ListAsync(session))[0];
        var second = await AddWorkspaceAsync(session);
        AssertStatus(HttpStatusCode.OK, await DeleteAsync(session, second));

        var response = await DeleteAsync(session, first);

        AssertStatus(HttpStatusCode.Conflict, response);
        Assert.Equal("last_workspace", await CodeAsync(response));
        Assert.Equal([first], await ListAsync(session));
    }

    [Fact]
    public async Task TwoDeletionsAtOnceCannotEmptyTheOrganization()
    {
        var session = await Host.RegisterAsync();
        var first = (await ListAsync(session))[0];
        var second = await AddWorkspaceAsync(session);

        var answers = await Task.WhenAll(DeleteAsync(session, first), DeleteAsync(session, second));

        Assert.Single(answers, a => a.StatusCode == HttpStatusCode.OK);
        Assert.Single(answers, a => a.StatusCode == HttpStatusCode.Conflict);
        Assert.Single(await ListAsync(session));
    }

    [Fact]
    public async Task AnotherOrganizationsWorkspace_IsNotFound_ForEveryAction_AndUntouched()
    {
        var ana = await Host.RegisterAsync();
        var bob = await Host.RegisterAsync();
        var anas = await AddWorkspaceAsync(ana);
        await AddWorkspaceAsync(bob);

        AssertStatus(HttpStatusCode.NotFound, await Host.GetAsync($"/v1/workspaces/{anas}/deletion", bob.AccessToken));
        AssertStatus(HttpStatusCode.NotFound, await DeleteAsync(bob, anas));
        Assert.Contains(anas, await ListAsync(ana));

        await DeleteAsync(ana, anas);
        AssertStatus(HttpStatusCode.NotFound, await RestoreAsync(bob, anas));
        Assert.Empty(await ListAsync(bob, "/v1/workspaces/deleted"));
        Assert.Equal([anas], await ListAsync(ana, "/v1/workspaces/deleted"));
    }

    [Fact]
    public async Task DeletingTwice_AndRestoringALiveWorkspace_AreNotFound()
    {
        var session = await Host.RegisterAsync();
        var second = await AddWorkspaceAsync(session);
        await AddWorkspaceAsync(session, "Third");

        AssertStatus(HttpStatusCode.NotFound, await RestoreAsync(session, second));
        AssertStatus(HttpStatusCode.OK, await DeleteAsync(session, second));
        AssertStatus(HttpStatusCode.NotFound, await DeleteAsync(session, second));
    }

    [Fact]
    public async Task AnIndividualCreatorKeepsTheirWorkspace()
    {
        var creator = await Host.RegisterAsync(businessModel: "creator");
        var workspace = (await ListAsync(creator))[0];

        // The role does not hold the permission by default.
        AssertStatus(HttpStatusCode.Forbidden, await DeleteAsync(creator, workspace));

        // With the permission granted by hand, the model still refuses.
        var token = Host.Factory.CreateAccessToken(
            creator.UserId, creator.AgencyId, OrganizationRole.ContentWriter, PermissionKeys.All);
        var response = await Host.DeleteAsync($"/v1/workspaces/{workspace}", token);

        AssertStatus(HttpStatusCode.Conflict, response);
        Assert.Equal("workspace_not_deletable", await CodeAsync(response));
    }

    [Fact]
    public async Task ThePostsTagsAndMediaOfADeletedWorkspaceAreLeftOut_AndComeBackOnRestore()
    {
        var session = await Host.RegisterAsync();
        var second = await AddWorkspaceAsync(session);
        var post = await PostAsync(session, second, "draft");
        var asset = Guid.NewGuid();
        await OwnerExecuteAsync(
            """
            INSERT INTO media_assets (id, agency_id, workspace_id, file_name, mime_type, media_type, file_size_bytes, storage_key)
            VALUES (@asset, @agencyId, @workspaceId, 'a.png', 'image/png', 'image', 10, @key)
            """,
            new { asset, agencyId = session.AgencyId, workspaceId = second, key = $"{session.AgencyId}/{asset}.png" });
        await OwnerExecuteAsync(
            "INSERT INTO content_tags (agency_id, workspace_id, name) VALUES (@agencyId, @workspaceId, 'Launch')",
            new { agencyId = session.AgencyId, workspaceId = second });

        async Task<(int Posts, HttpStatusCode Post, int Tags, int Media, HttpStatusCode Asset)> LookAsync()
        {
            var posts = await ApiTestHost.ReadJsonAsync(await Host.GetAsync("/v1/content/posts", session.AccessToken));
            var one = await Host.GetAsync($"/v1/content/posts/{post}", session.AccessToken);
            var tags = await ApiTestHost.ReadJsonAsync(await Host.GetAsync("/v1/content/tags", session.AccessToken));
            var media = await ApiTestHost.ReadJsonAsync(await Host.GetAsync($"/v1/media/assets?workspaceId={second}", session.AccessToken));
            var file = await Host.GetAsync($"/v1/media/assets/{asset}", session.AccessToken);
            return (posts.GetProperty("total").GetInt32(), one.StatusCode, tags.GetArrayLength(), media.GetProperty("total").GetInt32(), file.StatusCode);
        }

        Assert.Equal((1, HttpStatusCode.OK, 1, 1, HttpStatusCode.OK), await LookAsync());

        AssertStatus(HttpStatusCode.OK, await DeleteAsync(session, second));
        Assert.Equal((0, HttpStatusCode.NotFound, 0, 0, HttpStatusCode.NotFound), await LookAsync());
        AssertStatus(HttpStatusCode.NotFound, await Host.PostAsync(
            "/v1/content/tags", new { workspaceId = second, name = "Another" }, session.AccessToken));

        AssertStatus(HttpStatusCode.NoContent, await RestoreAsync(session, second));
        Assert.Equal((1, HttpStatusCode.OK, 1, 1, HttpStatusCode.OK), await LookAsync());
    }
}
