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
/// The rules of email templates. Each method re-checks the permission its endpoint names, and adding or changing needs Email enabled
/// for the organization (as email hosting does); reading and deleting do not, so a template can always be seen and removed. Names,
/// subjects and bodies are never logged: only ids.
/// </summary>
public sealed class EmailTemplateService(
    IEmailTemplateRepository repository,
    IEmailImageRepository images,
    IEmailLayoutRepository layouts,
    ITenantContext tenant,
    ILogger<EmailTemplateService> logger) : IEmailTemplateService
{
    /// <summary>How many numbered names a copy tries before giving up ("Copy of X (20)").</summary>
    public const int MaxCopyNames = 20;

    public async Task<EmailTemplateListResponse> ListAsync(EmailTemplateListQuery query, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesView, "see email templates");
        query.Validate().ThrowIfAny();

        if (query.WorkspaceId is { } workspaceId)
        {
            await RequireWorkspaceAsync(agencyId, userId, workspaceId, cancellationToken);
        }

        var page = await repository.ListAsync(
            agencyId, userId, query.WorkspaceId, query.PageSize, (query.Page - 1) * query.PageSize, cancellationToken);
        var enabled = await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken);

        var items = page.Items
            .Select(row => new EmailTemplateListItemResponse(
                row.Id, row.WorkspaceId, row.Name, row.Subject, row.PreviewText, row.Excerpt, row.CreatedAt, row.UpdatedAt))
            .ToList();
        return new EmailTemplateListResponse(
            items, query.Page, query.PageSize, page.TotalCount, (page.TotalCount + query.PageSize - 1) / query.PageSize, enabled);
    }

    public async Task<EmailTemplateResponse> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesView, "see email templates");
        return ToResponse(await RequireTemplateAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<EmailTemplateResponse> CreateAsync(SaveEmailTemplateRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesManage, "write email templates");

        var errors = new ValidationErrors();
        if (request.WorkspaceId is null || request.WorkspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        var values = EmailTemplateRules.Check(request, errors);
        errors.ThrowIfAny();

        var workspaceId = request.WorkspaceId!.Value;
        await RequireWorkspaceAsync(agencyId, userId, workspaceId, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        await EmailImageAccess.RequireReferencedAsync(images, agencyId, userId, workspaceId, values!.BodyDoc, cancellationToken);

        var id = Guid.NewGuid();
        Check(await repository.InsertAsync(agencyId, userId, workspaceId, id, values!, cancellationToken));

        logger.LogInformation("User {UserId} added email template {TemplateId} to workspace {WorkspaceId}", userId, id, workspaceId);
        return ToResponse(await RequireTemplateAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<EmailTemplateResponse> UpdateAsync(Guid id, SaveEmailTemplateRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesManage, "write email templates");
        var current = await RequireTemplateAsync(agencyId, userId, id, cancellationToken);

        var errors = new ValidationErrors();
        var values = EmailTemplateRules.Check(request, errors);
        if (request.ExpectedUpdatedAt is null)
        {
            errors.Add("expectedUpdatedAt", "Reload the template and try again.");
        }

        errors.ThrowIfAny();
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        await EmailImageAccess.RequireReferencedAsync(images, agencyId, userId, current.WorkspaceId, values!.BodyDoc, cancellationToken);

        Check(await repository.UpdateAsync(agencyId, userId, id, values!, request.ExpectedUpdatedAt!.Value, cancellationToken));

        logger.LogInformation("User {UserId} edited email template {TemplateId}", userId, id);
        return ToResponse(await RequireTemplateAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<EmailTemplateResponse> DuplicateAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesManage, "write email templates");
        var source = await RequireTemplateAsync(agencyId, userId, id, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);

        for (var attempt = 1; attempt <= MaxCopyNames; attempt++)
        {
            var copyId = Guid.NewGuid();
            var values = new EmailTemplateValues(
                EmailTemplateRules.CopyName(source.Name, attempt), source.Subject, source.PreviewText, source.BodyDoc, source.BodyText);
            var result = await repository.InsertAsync(agencyId, userId, source.WorkspaceId, copyId, values, cancellationToken);
            if (result == EmailTemplateWriteResult.NameTaken)
            {
                continue;
            }

            Check(result);
            // A drawn template keeps its canvas in the copy, so the copy opens in the canvas editor too.
            await layouts.CopyAsync(agencyId, userId, EmailLayoutKind.Template, id, copyId, cancellationToken);
            logger.LogInformation("User {UserId} copied email template {TemplateId} as {CopyId}", userId, id, copyId);
            return ToResponse(await RequireTemplateAsync(agencyId, userId, copyId, cancellationToken));
        }

        throw new ConflictException("There are already many copies of this template. Rename one and try again.", "email_template_exists");
    }

    public async Task DeleteAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesManage, "delete email templates");
        if (!await repository.DeleteAsync(agencyId, userId, id, cancellationToken))
        {
            throw NotFound();
        }

        logger.LogInformation("User {UserId} deleted email template {TemplateId}", userId, id);
    }

    public async Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesView, "see email templates");
        var row = await RequireTemplateAsync(agencyId, userId, id, cancellationToken);
        var sources = await EmailImageAccess.PreviewSourcesAsync(images, agencyId, userId, row.BodyDoc, cancellationToken);
        return EmailRenderer.ToHtml(row.Subject, row.PreviewText, Parse(row.BodyDoc), imageSource: sources);
    }

    // The endpoint's policy has already looked at the access token; this is the same rule again, so no other caller can skip it.
    private (Guid AgencyId, Guid UserId) Require(string permission, string what)
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        if (!tenant.HasPermission(permission))
        {
            throw new ForbiddenException($"Your role is not allowed to {what}.", "insufficient_permission");
        }

        return (agencyId, userId);
    }

    private async Task RequireWorkspaceAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        if (!await repository.WorkspaceExistsAsync(agencyId, userId, workspaceId, cancellationToken))
        {
            throw WorkspaceNotFound();
        }
    }

    private async Task RequireEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        if (!await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Email is not enabled for your organization. Ask the platform administrator.", "platform_not_enabled");
        }
    }

    private async Task<EmailTemplateRow> RequireTemplateAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken) =>
        await repository.FindAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();

    private static void Check(EmailTemplateWriteResult result)
    {
        switch (result)
        {
            case EmailTemplateWriteResult.Saved:
                return;
            case EmailTemplateWriteResult.WorkspaceNotFound:
                throw WorkspaceNotFound();
            case EmailTemplateWriteResult.NameTaken:
                throw new ConflictException("There is already a template with that name.", "email_template_exists");
            case EmailTemplateWriteResult.Changed:
                throw new ConflictException(
                    "This template was changed after you opened it. Reload it to see the latest version.", "email_template_changed");
            default:
                throw NotFound();
        }
    }

    private static NotFoundException NotFound() => new("That email template was not found.", "email_template_not_found");

    private static NotFoundException WorkspaceNotFound() => new("That product or client was not found.", "workspace_not_found");

    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private static EmailTemplateResponse ToResponse(EmailTemplateRow row) => new(
        row.Id, row.WorkspaceId, row.Name, row.Subject, row.PreviewText, Parse(row.BodyDoc), row.BodyText, row.CreatedAt, row.UpdatedAt);
}
