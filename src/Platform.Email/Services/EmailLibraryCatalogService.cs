using System.Text.Json;
using Microsoft.Extensions.Logging;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// What a member does with the library: sees the published designs, previews one, and copies one into a product or client of their
/// organization. All of it needs <c>emailtemplates.manage</c> (the permission to make a template), checked here and, again, by every
/// database function. A copy saves no template: it copies the design's pictures into the product or client (new ids, so the library's
/// own pictures are never referred to by an organization's email) and hands back the design as a draft. Names, subjects and bodies are
/// never logged: ids only.
/// </summary>
public sealed class EmailLibraryCatalogService(
    IEmailLibraryRepository library,
    IEmailImageRepository images,
    ITenantContext tenant,
    ILogger<EmailLibraryCatalogService> logger) : IEmailLibraryCatalogService
{
    public async Task<IReadOnlyList<LibraryDesignResponse>> ListAsync(CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();
        var rows = await library.ListPublishedAsync(agencyId, userId, cancellationToken);
        return rows.Select(row => new LibraryDesignResponse(row.Id, row.Name, row.Description, row.Subject, row.PreviewText, row.UpdatedAt)).ToList();
    }

    public async Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();
        var design = await library.FindPublishedAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();

        using var document = JsonDocument.Parse(design.BodyDoc);
        var wanted = EmailImageRules.References(document.RootElement);
        var pictures = (await library.PublishedImagesAsync(agencyId, userId, wanted, cancellationToken))
            .ToDictionary(picture => picture.Id, picture => $"data:{picture.ContentType};base64,{Convert.ToBase64String(picture.Data)}");

        return EmailRenderer.ToHtml(design.Subject, design.PreviewText, document.RootElement, imageSource: pictureId => pictures.GetValueOrDefault(pictureId));
    }

    public async Task<LibraryCopyResponse> CopyAsync(Guid id, CopyLibraryDesignRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();

        if (request.WorkspaceId is null || request.WorkspaceId == Guid.Empty)
        {
            var errors = new ValidationErrors();
            errors.Add("workspaceId", "Choose a product or client.");
            errors.ThrowIfAny();
        }

        var workspaceId = request.WorkspaceId!.Value;
        if (!await images.WorkspaceExistsAsync(agencyId, userId, workspaceId, cancellationToken))
        {
            throw new NotFoundException("That product or client was not found.", "workspace_not_found");
        }

        if (!await images.IsEmailEnabledAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Email is not enabled for your organization. Ask the platform administrator.", "platform_not_enabled");
        }

        var design = await library.FindPublishedAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();

        string body;
        using (var document = JsonDocument.Parse(design.BodyDoc))
        {
            var wanted = EmailImageRules.References(document.RootElement);
            var pictures = await library.PublishedImagesAsync(agencyId, userId, wanted, cancellationToken);
            if (wanted.Any(pictureId => pictures.All(picture => picture.Id != pictureId)))
            {
                throw new ConflictException(
                    "This design needs a picture that is not available. Ask the platform administrator.", "library_picture_missing");
            }

            // One copy of each picture, for this product or client only.
            var copies = new Dictionary<Guid, Guid>();
            foreach (var picture in pictures)
            {
                var copyId = Guid.NewGuid();
                await images.InsertAsync(agencyId, userId, workspaceId, copyId, picture.ContentType, picture.Data, cancellationToken);
                copies[picture.Id] = copyId;
            }

            body = EmailImageRules.Remap(design.BodyDoc, copies);
        }

        logger.LogInformation("User {UserId} started a template from email design {DesignId} in workspace {WorkspaceId}", userId, id, workspaceId);
        using var copied = JsonDocument.Parse(body);
        return new LibraryCopyResponse(design.Name, design.Subject, design.PreviewText, copied.RootElement.Clone());
    }

    // The endpoint's policy has looked at the token; this is the same rule again, so no other caller can skip it.
    private (Guid AgencyId, Guid UserId) Require()
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        if (!tenant.HasPermission(PermissionKeys.EmailTemplatesManage))
        {
            throw new ForbiddenException("Your role is not allowed to write email templates.", "insufficient_permission");
        }

        return (agencyId, userId);
    }

    private static NotFoundException NotFound() => new("That design was not found.", "library_template_not_found");
}
