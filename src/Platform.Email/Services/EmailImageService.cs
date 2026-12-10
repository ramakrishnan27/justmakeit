using System.Text.Json;
using Microsoft.Extensions.Logging;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// Pictures of emails. Whoever may write an email template or a campaign may add one and see it; nobody else. The type is found from the
/// bytes, so a file that is called a picture and is not one is refused. The picture's bytes are never logged: only ids.
/// </summary>
public sealed class EmailImageService(
    IEmailImageRepository repository,
    ITenantContext tenant,
    ILogger<EmailImageService> logger) : IEmailImageService
{
    public async Task<EmailImageResponse> UploadAsync(Guid? workspaceId, byte[] data, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesManage, PermissionKeys.CampaignsCreate, "add pictures to emails");

        var errors = new ValidationErrors();
        if (workspaceId is null || workspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        string? contentType = null;
        if (data.Length == 0)
        {
            errors.Add("file", "Choose a picture.");
        }
        else if (data.Length > EmailImageRules.MaxBytes)
        {
            errors.Add("file", "A picture can be at most 1 MB. Make it smaller and try again.");
        }
        else if ((contentType = EmailImageRules.Sniff(data)) is null)
        {
            errors.Add("file", "Use a PNG, JPEG or GIF picture.");
        }

        errors.ThrowIfAny();

        if (!await repository.WorkspaceExistsAsync(agencyId, userId, workspaceId!.Value, cancellationToken))
        {
            throw new NotFoundException("That product or client was not found.", "workspace_not_found");
        }

        if (!await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Email is not enabled for your organization. Ask the platform administrator.", "platform_not_enabled");
        }

        var id = Guid.NewGuid();
        await repository.InsertAsync(agencyId, userId, workspaceId.Value, id, contentType!, data, cancellationToken);

        logger.LogInformation("User {UserId} added email picture {ImageId} ({Bytes} bytes) to workspace {WorkspaceId}", userId, id, data.Length, workspaceId);
        return new EmailImageResponse(id, workspaceId.Value, contentType!, data.Length);
    }

    public async Task<EmailImageData> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require(PermissionKeys.EmailTemplatesView, PermissionKeys.CampaignsView, "see pictures of emails");
        return await repository.FindAsync(agencyId, userId, id, cancellationToken)
               ?? throw new NotFoundException("That picture was not found.", "email_image_not_found");
    }

    // The endpoint's policy has looked at the token; this is the same rule again, with either of the two permissions that write
    // (or read) an email, so no other caller can skip it.
    private (Guid AgencyId, Guid UserId) Require(string permission, string orPermission, string what)
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        if (!tenant.HasPermission(permission) && !tenant.HasPermission(orPermission))
        {
            throw new ForbiddenException($"Your role is not allowed to {what}.", "insufficient_permission");
        }

        return (agencyId, userId);
    }
}

/// <summary>What a template or a campaign does with the pictures its document refers to. Static helpers over the repository.</summary>
public static class EmailImageAccess
{
    /// <summary>Refuses a document that points at a picture which is not one of this product or client's.</summary>
    public static async Task RequireReferencedAsync(
        IEmailImageRepository images, Guid agencyId, Guid userId, Guid workspaceId, string bodyDoc, CancellationToken cancellationToken)
    {
        using var document = JsonDocument.Parse(bodyDoc);
        var wanted = EmailImageRules.References(document.RootElement);
        if (wanted.Count == 0)
        {
            return;
        }

        var found = await images.ExistingAsync(agencyId, userId, workspaceId, wanted, cancellationToken);
        if (wanted.Any(id => !found.Contains(id)))
        {
            var errors = new ValidationErrors();
            errors.Add("bodyDoc", "A picture in the email is no longer available. Remove it and add it again.");
            errors.ThrowIfAny();
        }
    }

    /// <summary>
    /// For the preview: each picture as a <c>data:</c> address, which the sandboxed frame may show (it has no sign-in of its own).
    /// A picture that cannot be found is left out.
    /// </summary>
    public static async Task<Func<Guid, string?>> PreviewSourcesAsync(
        IEmailImageRepository images, Guid agencyId, Guid userId, string bodyDoc, CancellationToken cancellationToken)
    {
        using var document = JsonDocument.Parse(bodyDoc);
        var loaded = await images.LoadAsync(agencyId, userId, EmailImageRules.References(document.RootElement), cancellationToken);
        var sources = loaded.ToDictionary(image => image.Id, image => $"data:{image.ContentType};base64,{Convert.ToBase64String(image.Data)}");
        return id => sources.GetValueOrDefault(id);
    }
}
