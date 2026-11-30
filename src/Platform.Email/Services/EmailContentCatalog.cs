using Platform.Email.Interfaces;
using Platform.Helpers.ContentList;

namespace Platform.Email.Services;

/// <summary>The email templates as Content Studio's list asks for them, through the contract in Core.</summary>
public sealed class EmailContentCatalog(IEmailTemplateRepository repository) : IEmailContentCatalog
{
    public async Task<EmailContentList> ListAsync(Guid agencyId, Guid userId, EmailContentQuery query, CancellationToken cancellationToken)
    {
        var (items, total) = await repository.ListForContentAsync(agencyId, userId, query, cancellationToken);
        var enabled = await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken);
        return new EmailContentList(items, total, enabled);
    }
}
