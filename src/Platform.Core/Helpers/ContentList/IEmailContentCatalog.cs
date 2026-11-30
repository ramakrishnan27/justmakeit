namespace Platform.Helpers.ContentList;

/// <summary>
/// How Content Studio's list shows email templates without referencing the Email project: the reason this lives in Core is the one
/// <c>IMediaAssetCatalog</c> has. Platform.Email implements it and Platform.Api registers it.
/// </summary>
public interface IEmailContentCatalog
{
    /// <summary>
    /// The organization's email templates that match, newest first (<c>created_at</c>, then id, both descending), at most
    /// <see cref="EmailContentQuery.Take"/> of them, with how many match in all. Templates of a deleted product or client are left
    /// out. Callers have already checked that the person may see email templates.
    /// </summary>
    Task<EmailContentList> ListAsync(Guid agencyId, Guid userId, EmailContentQuery query, CancellationToken cancellationToken);
}

/// <param name="From">Made at or after this moment.</param>
/// <param name="To">Made before this moment.</param>
/// <param name="Search">Text to find in the name, the subject or the message, in any letter case.</param>
/// <param name="Take">The most to answer. Zero asks for the count only.</param>
public sealed record EmailContentQuery(Guid? WorkspaceId, DateTimeOffset? From, DateTimeOffset? To, string? Search, int Take);

/// <param name="EmailEnabled">Whether the Site admin enabled Email for the organization: adding and copying templates need it.</param>
public sealed record EmailContentList(IReadOnlyList<EmailContentItem> Items, int TotalCount, bool EmailEnabled);

public sealed record EmailContentItem(
    Guid Id,
    Guid WorkspaceId,
    string Name,
    string Subject,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);
