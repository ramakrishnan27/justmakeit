using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// Keeps the canvas of an email a member drew, beside the email itself (which is one picture, see <c>pictureDoc</c> in the web app).
/// Reading a layout needs what reading the email needs; keeping one needs what writing the email needs, the Email channel enabled,
/// and for a campaign that it can still be edited. The layout is stored as the editor wrote it and never read into. Only ids are logged.
/// </summary>
public sealed class EmailLayoutService(
    IEmailLayoutRepository layouts,
    IEmailTemplateRepository templates,
    ICampaignRepository campaigns,
    ITenantContext tenant,
    ILogger<EmailLayoutService> logger) : IEmailLayoutService
{
    public async Task<EmailLayoutResponse> GetTemplateLayoutAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = RequirePermission(PermissionKeys.EmailTemplatesView, "see email templates");
        await RequireTemplateAsync(agencyId, userId, id, cancellationToken);
        return await ReadAsync(agencyId, userId, EmailLayoutKind.Template, id, cancellationToken);
    }

    public async Task SaveTemplateLayoutAsync(Guid id, SaveEmailLayoutRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = RequirePermission(PermissionKeys.EmailTemplatesManage, "write email templates");
        var layout = Check(request);
        await RequireTemplateAsync(agencyId, userId, id, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, templates.IsEmailEnabledAsync, cancellationToken);

        if (!await layouts.SetAsync(agencyId, userId, EmailLayoutKind.Template, id, layout, cancellationToken))
        {
            throw TemplateNotFound();
        }

        logger.LogInformation("User {UserId} kept the canvas of email template {TemplateId}", userId, id);
    }

    public async Task<EmailLayoutResponse> GetCampaignLayoutAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await CampaignAccess.RequireAsync(
            tenant, campaigns, PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        return await ReadAsync(agencyId, userId, EmailLayoutKind.Campaign, id, cancellationToken);
    }

    public async Task SaveCampaignLayoutAsync(Guid id, SaveEmailLayoutRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await CampaignAccess.RequireAsync(
            tenant, campaigns, PermissionKeys.CampaignsCreate, "write campaigns", cancellationToken);
        var layout = Check(request);
        var campaign = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        if (campaign.Status is not (CampaignValues.Draft or CampaignValues.Scheduled or CampaignValues.Failed))
        {
            throw new ConflictException(
                "A campaign that is being sent or was sent cannot be changed. Duplicate it to send another.", "campaign_not_editable");
        }

        await RequireEmailEnabledAsync(agencyId, userId, campaigns.IsEmailEnabledAsync, cancellationToken);

        if (!await layouts.SetAsync(agencyId, userId, EmailLayoutKind.Campaign, id, layout, cancellationToken))
        {
            throw CampaignNotFound();
        }

        logger.LogInformation("User {UserId} kept the canvas of campaign {CampaignId}", userId, id);
    }

    private async Task<EmailLayoutResponse> ReadAsync(
        Guid agencyId, Guid userId, EmailLayoutKind kind, Guid id, CancellationToken cancellationToken)
    {
        var layout = await layouts.GetAsync(agencyId, userId, kind, id, cancellationToken);
        if (layout is null)
        {
            return new EmailLayoutResponse(null);
        }

        using var document = JsonDocument.Parse(layout);
        return new EmailLayoutResponse(document.RootElement.Clone());
    }

    /// <summary>The layout as JSON text, after checking that it is an object within the limit. Problems go to <c>layout</c>.</summary>
    private static string Check(SaveEmailLayoutRequest request)
    {
        var errors = new ValidationErrors();
        if (request.Layout is not { ValueKind: JsonValueKind.Object } layout)
        {
            errors.Add("layout", "The layout is missing.");
        }
        else if (Encoding.UTF8.GetByteCount(layout.GetRawText()) > EmailLibraryRules.MaxLayoutBytes)
        {
            errors.Add("layout", "The design is too large to keep. Remove some of it and try again.");
        }

        errors.ThrowIfAny();
        return request.Layout!.Value.GetRawText();
    }

    // The endpoint's policy has already looked at the access token; this is the same rule again, so no other caller can skip it.
    private (Guid AgencyId, Guid UserId) RequirePermission(string permission, string what)
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();
        if (!tenant.HasPermission(permission))
        {
            throw new ForbiddenException($"Your role is not allowed to {what}.", "insufficient_permission");
        }

        return (agencyId, userId);
    }

    private async Task RequireTemplateAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        if (await templates.FindAsync(agencyId, userId, id, cancellationToken) is null)
        {
            throw TemplateNotFound();
        }
    }

    private async Task<CampaignRow> RequireCampaignAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken) =>
        await campaigns.FindAsync(agencyId, userId, id, cancellationToken) ?? throw CampaignNotFound();

    private static async Task RequireEmailEnabledAsync(
        Guid agencyId, Guid userId, Func<Guid, Guid, CancellationToken, Task<bool>> isEnabled, CancellationToken cancellationToken)
    {
        if (!await isEnabled(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Email is not enabled for your organization. Ask the platform administrator.", "platform_not_enabled");
        }
    }

    private static NotFoundException TemplateNotFound() => new("That email template was not found.", "email_template_not_found");

    private static NotFoundException CampaignNotFound() => new("That campaign was not found.", "campaign_not_found");
}
