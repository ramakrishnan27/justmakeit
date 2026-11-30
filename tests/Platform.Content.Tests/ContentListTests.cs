using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using NSubstitute;
using Platform.Content.DTOs;
using Platform.Content.Entities;
using Platform.Content.Features.Posts;
using Platform.Content.Interfaces;
using Platform.Content.Tests.Support;
using Platform.Helpers.Constants;
using Platform.Helpers.ContentList;
using Platform.Helpers.Exceptions;

namespace Platform.Content.Tests;

/// <summary>Email templates in the content list: one list of posts and templates, newest first, under one set of filters and counts.</summary>
public sealed class ContentListTests : ServiceTestBase
{
    private readonly IContentEmailList _emails = Substitute.For<IContentEmailList>();
    private readonly PostService _service;
    private readonly List<PostSummary> _posts = [];
    private readonly List<EmailContentItem> _templates = [];
    private PostFilter? _postFilter;
    private EmailContentQuery? _emailQuery;
    private bool _emailEnabled = true;

    public ContentListTests()
    {
        _service = new PostService(Posts, Lookups, Campaigns, Media, Usage, _emails, Tenant, Time, NullLogger<PostService>.Instance);
        SignIn(PermissionKeys.ContentStudioView, PermissionKeys.EmailTemplatesView);

        // Both stand-ins answer as the database does: newest first, filtered by kind, cut to what was asked.
        Posts.ListAsync(default, default, default!, default).ReturnsForAnyArgs(call =>
        {
            _postFilter = call.ArgAt<PostFilter>(2);
            var matching = _posts.Where(p => _postFilter.Type is null || p.ContentType == _postFilter.Type)
                .OrderByDescending(p => p.CreatedAt).ToList();
            return new PostListResult
            {
                Items = matching.Skip((_postFilter.Page - 1) * _postFilter.PageSize).Take(_postFilter.PageSize).ToList(),
                Platforms = [],
                Tags = [],
                TypeCounts = _posts.GroupBy(p => p.ContentType).ToDictionary(g => g.Key, g => (long)g.Count())
            };
        });
        _emails.ListAsync(default, default, default!, default).ReturnsForAnyArgs(call =>
        {
            _emailQuery = call.ArgAt<EmailContentQuery>(2);
            return new EmailContentList(
                _templates.OrderByDescending(t => t.CreatedAt).Take(_emailQuery.Take).ToList(), _templates.Count, _emailEnabled);
        });
    }

    private void Post(string title, int minute, string type = "social_post") => _posts.Add(new PostSummary
    {
        Id = Guid.NewGuid(),
        WorkspaceId = TestData.WorkspaceId,
        ContentType = type,
        Title = title,
        Status = "draft",
        Visibility = "public",
        CreatedAt = TestData.Now.AddMinutes(minute)
    });

    private void Template(string name, int minute) => _templates.Add(new EmailContentItem(
        Guid.NewGuid(), TestData.WorkspaceId, name, $"About {name}", TestData.Now.AddMinutes(minute), TestData.Now.AddMinutes(minute)));

    private Task<PostPageResponse> List(PostListQuery? query = null) => _service.ListAsync(query ?? new PostListQuery(), default);

    private static string[] Titles(PostPageResponse page) => [.. page.Items.Select(item => item.Title)];

    [Fact]
    public async Task PostsAndTemplates_AreOneList_NewestFirst()
    {
        Post("p1", 1);
        Template("e2", 2);
        Post("p3", 3);
        Template("e4", 4);

        var page = await List();

        Assert.Equal(["e4", "p3", "e2", "p1"], Titles(page));
        Assert.Equal((4L, 1), (page.TotalCount, page.TotalPages));
        var email = page.Items[0];
        Assert.Equal(("email_template", "template", "About e4", ""), (email.ContentType, email.Status, email.Excerpt, email.Visibility));
        Assert.Empty(email.Platforms);
        Assert.Empty(email.Tags);
        Assert.Equal(2, page.TypeCounts["email_template"]);
        Assert.Equal(4, page.TypeCounts["all"]);
    }

    [Fact]
    public async Task Pages_RunAcrossBothSources_WithNothingMissingOrTwice()
    {
        for (var minute = 1; minute <= 11; minute++)
        {
            if (minute % 3 == 0 || minute > 9)
            {
                Template($"{minute:00}", minute);
            }
            else
            {
                Post($"{minute:00}", minute);
            }
        }

        var seen = new List<string>();
        for (var page = 1; page <= 3; page++)
        {
            var answer = await List(new PostListQuery(Page: page, PageSize: 4));
            Assert.Equal((11L, 3), (answer.TotalCount, answer.TotalPages));
            seen.AddRange(Titles(answer));
        }

        Assert.Equal(Enumerable.Range(1, 11).Reverse().Select(n => $"{n:00}"), seen);
        // Both were read from the top as far as the last page reached.
        Assert.Equal((1, 12), (_postFilter!.Page, _postFilter.PageSize));
        Assert.Equal(12, _emailQuery!.Take);
    }

    [Fact]
    public async Task WithNoTemplates_PostsArePagedAsBefore()
    {
        Post("p1", 1);
        Post("p2", 2);

        var page = await List(new PostListQuery(Page: 2, PageSize: 1));

        Assert.Equal(["p1"], Titles(page));
        Assert.Equal((2, 1), (_postFilter!.Page, _postFilter.PageSize));
    }

    [Fact]
    public async Task TheEmailTab_HoldsTemplatesOnly_AndPagesThem()
    {
        Post("p", 9);
        Template("e1", 1);
        Template("e2", 2);

        var page = await List(new PostListQuery(Type: "email_template", Page: 2, PageSize: 1));

        Assert.Equal(["e1"], Titles(page));
        Assert.Equal((2L, 2), (page.TotalCount, page.TotalPages));
        Assert.Equal(3, page.TypeCounts["all"]);
    }

    [Fact]
    public async Task ATabOfPosts_AsksOnlyForTheNumberOfTemplates()
    {
        Post("blog", 1, "blog_post");
        Template("e", 2);

        var page = await List(new PostListQuery(Type: "blog_post"));

        Assert.Equal(["blog"], Titles(page));
        Assert.Equal(0, _emailQuery!.Take);
        Assert.Equal(1, page.TypeCounts["email_template"]);
        Assert.Equal(1, page.TotalCount);
    }

    [Fact]
    public async Task ProductDateAndSearch_ApplyToTemplatesToo()
    {
        var from = TestData.Now.AddDays(-7);

        await List(new PostListQuery(WorkspaceId: TestData.WorkspaceId, From: from, Q: "  sale  "));

        Assert.Equal(new EmailContentQuery(TestData.WorkspaceId, from, null, "sale", 20), _emailQuery);
    }

    [Theory]
    [InlineData("draft", null)]
    [InlineData(null, "instagram")]
    public async Task AStatusOrPlatformFilter_LeavesTemplatesOut(string? status, string? platform)
    {
        Post("p", 1);
        Template("e", 2);

        var page = await List(new PostListQuery(Status: status, Platform: platform));

        Assert.Equal(["p"], Titles(page));
        Assert.Equal(0, page.TypeCounts["email_template"]);
        await _emails.DidNotReceiveWithAnyArgs().ListAsync(default, default, default!, default);
    }

    [Fact]
    public async Task WithoutThePermissionForTemplates_TheListHoldsPostsOnly()
    {
        SignIn(PermissionKeys.ContentStudioView);
        Post("p", 1);
        Template("e", 2);

        var all = await List();
        var tab = await List(new PostListQuery(Type: "email_template"));

        Assert.Equal(["p"], Titles(all));
        Assert.Empty(tab.Items);
        Assert.Equal(0, all.TypeCounts["email_template"]);
        await _emails.DidNotReceiveWithAnyArgs().ListAsync(default, default, default!, default);
    }

    [Fact]
    public async Task WhetherEmailIsEnabled_IsPassedOn()
    {
        _emailEnabled = false;

        Assert.False((await List()).EmailEnabled);
    }

    [Theory]
    [InlineData(501, 20)]
    [InlineData(101, 100)]
    [InlineData(int.MaxValue, 100)]
    public async Task APageBeyondTenThousandRows_IsRefused(int page, int pageSize)
    {
        var failure = await Assert.ThrowsAsync<BadRequestException>(() => List(new PostListQuery(Page: page, PageSize: pageSize)));

        Assert.True(failure.Errors!.ContainsKey("page"));
    }

    [Fact]
    public async Task TheLastAllowedPage_IsRead() => Assert.Empty((await List(new PostListQuery(Page: 500, PageSize: 20))).Items);

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheModule_UsesTheEmailCatalog_WhicheverWasRegisteredFirst(bool catalogFirst)
    {
        var services = new ServiceCollection();
        var catalog = Substitute.For<IEmailContentCatalog>();
        if (catalogFirst)
        {
            services.AddSingleton(catalog);
        }

        services.AddContentModule();
        if (!catalogFirst)
        {
            services.AddSingleton(catalog);
        }

        using var provider = services.BuildServiceProvider();
        using var scope = provider.CreateScope();
        Assert.IsType<CatalogEmailList>(scope.ServiceProvider.GetRequiredService<IContentEmailList>());
    }

    [Fact]
    public async Task WithNoEmailChannel_ThereAreNoTemplates()
    {
        using var provider = new ServiceCollection().AddContentModule().BuildServiceProvider();
        using var scope = provider.CreateScope();
        var list = scope.ServiceProvider.GetRequiredService<IContentEmailList>();

        Assert.IsType<NoEmailList>(list);
        Assert.Empty((await list.ListAsync(TestData.AgencyId, TestData.UserId, new EmailContentQuery(null, null, null, null, 5), default)).Items);
    }
}
