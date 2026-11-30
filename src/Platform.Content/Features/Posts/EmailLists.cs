using Platform.Content.Interfaces;
using Platform.Helpers.ContentList;

namespace Platform.Content.Features.Posts;

/// <summary>The email templates of the Email channel, reached through the contract in Core.</summary>
public sealed class CatalogEmailList(IEmailContentCatalog catalog) : IContentEmailList
{
    public Task<EmailContentList> ListAsync(Guid agencyId, Guid userId, EmailContentQuery query, CancellationToken cancellationToken) =>
        catalog.ListAsync(agencyId, userId, query, cancellationToken);
}

/// <summary>No Email channel registered: the list holds posts only.</summary>
public sealed class NoEmailList : IContentEmailList
{
    public Task<EmailContentList> ListAsync(Guid agencyId, Guid userId, EmailContentQuery query, CancellationToken cancellationToken) =>
        Task.FromResult(new EmailContentList([], 0, true));
}
