using Platform.Email.DTOs;

namespace Platform.Email.Interfaces;

/// <summary>The email hosting configurations of each product or client. Every method needs <c>emailhosting.manage</c>.</summary>
public interface IEmailHostingService
{
    Task<EmailHostingListResponse> ListAsync(Guid? workspaceId, CancellationToken cancellationToken);

    Task<EmailHostingResponse> CreateAsync(SaveEmailHostingRequest request, CancellationToken cancellationToken);

    Task<EmailHostingResponse> UpdateAsync(Guid id, SaveEmailHostingRequest request, CancellationToken cancellationToken);

    Task DeleteAsync(Guid id, CancellationToken cancellationToken);

    /// <summary>Sends one fixed test message with a saved configuration.</summary>
    Task<TestEmailResponse> SendTestAsync(Guid id, SendTestEmailRequest request, CancellationToken cancellationToken);
}
