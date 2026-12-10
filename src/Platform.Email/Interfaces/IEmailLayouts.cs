using Platform.Email.DTOs;

namespace Platform.Email.Interfaces;

/// <summary>Which kind of email a canvas layout belongs to.</summary>
public enum EmailLayoutKind
{
    Template,
    Campaign
}

/// <summary>
/// The canvas layouts of the emails members drew (<c>027_email_design_layouts.sql</c>). Every method opens a connection for the
/// organization and user it is given, so row-level security applies, and writes the organization into each WHERE as well.
/// </summary>
public interface IEmailLayoutRepository
{
    /// <summary>The layout of a template or campaign as JSON text, or null when it has none.</summary>
    Task<string?> GetAsync(Guid agencyId, Guid userId, EmailLayoutKind kind, Guid ownerId, CancellationToken cancellationToken);

    /// <summary>Keeps the layout. False when the organization has no such template or campaign (nothing is written).</summary>
    Task<bool> SetAsync(Guid agencyId, Guid userId, EmailLayoutKind kind, Guid ownerId, string layout, CancellationToken cancellationToken);

    /// <summary>Gives <paramref name="toId"/> a copy of the layout of <paramref name="fromId"/>, when that one has a layout.</summary>
    Task CopyAsync(Guid agencyId, Guid userId, EmailLayoutKind kind, Guid fromId, Guid toId, CancellationToken cancellationToken);
}

/// <summary>Reading and keeping the canvas of a template or a campaign (the Canva-style editor).</summary>
public interface IEmailLayoutService
{
    Task<EmailLayoutResponse> GetTemplateLayoutAsync(Guid id, CancellationToken cancellationToken);

    Task SaveTemplateLayoutAsync(Guid id, SaveEmailLayoutRequest request, CancellationToken cancellationToken);

    Task<EmailLayoutResponse> GetCampaignLayoutAsync(Guid id, CancellationToken cancellationToken);

    Task SaveCampaignLayoutAsync(Guid id, SaveEmailLayoutRequest request, CancellationToken cancellationToken);
}
