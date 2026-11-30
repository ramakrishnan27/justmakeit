using Platform.Email.DTOs;

namespace Platform.Email.Interfaces;

/// <summary>Email templates: reading and previewing needs <c>emailtemplates.view</c>, everything that changes them <c>emailtemplates.manage</c>.</summary>
public interface IEmailTemplateService
{
    Task<EmailTemplateListResponse> ListAsync(EmailTemplateListQuery query, CancellationToken cancellationToken);

    Task<EmailTemplateResponse> GetAsync(Guid id, CancellationToken cancellationToken);

    Task<EmailTemplateResponse> CreateAsync(SaveEmailTemplateRequest request, CancellationToken cancellationToken);

    Task<EmailTemplateResponse> UpdateAsync(Guid id, SaveEmailTemplateRequest request, CancellationToken cancellationToken);

    Task<EmailTemplateResponse> DuplicateAsync(Guid id, CancellationToken cancellationToken);

    Task DeleteAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>The saved template as the HTML of the email.</summary>
    Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken);
}
