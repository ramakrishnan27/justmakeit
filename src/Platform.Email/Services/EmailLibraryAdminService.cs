using System.Text.Json;
using Microsoft.Extensions.Logging;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// The Site admin's library of designs. The policy on the endpoints lets only a Site admin in and every database function asks again,
/// so this class needs only to know who is signed in. Names, subjects, descriptions, bodies and the bytes of a picture are never logged:
/// ids only.
/// </summary>
public sealed class EmailLibraryAdminService(
    IEmailLibraryRepository library,
    ITenantContext tenant,
    ILogger<EmailLibraryAdminService> logger) : IEmailLibraryAdminService
{
    public async Task<IReadOnlyList<LibraryTemplateListItemResponse>> ListAsync(CancellationToken cancellationToken)
    {
        var rows = await library.ListAsync(tenant.RequireUserId(), cancellationToken);
        return rows
            .Select(row => new LibraryTemplateListItemResponse(
                row.Id, row.Name, row.Description, row.Subject, row.PreviewText, row.IsPublished, row.CreatedAt, row.UpdatedAt))
            .ToList();
    }

    public async Task<LibraryTemplateResponse> GetAsync(Guid id, CancellationToken cancellationToken) =>
        ToResponse(await RequireAsync(tenant.RequireUserId(), id, cancellationToken));

    public async Task<LibraryTemplateResponse> CreateAsync(SaveLibraryTemplateRequest request, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        var errors = new ValidationErrors();
        var values = EmailLibraryRules.Check(request, errors);
        errors.ThrowIfAny();
        await RequirePicturesAsync(userId, values!.BodyDoc, cancellationToken);

        var id = await library.CreateAsync(userId, values, request.IsPublished ?? true, cancellationToken)
                 ?? throw NameTaken();

        logger.LogInformation("Site admin {UserId} added email design {DesignId}", userId, id);
        return ToResponse(await RequireAsync(userId, id, cancellationToken));
    }

    public async Task<LibraryTemplateResponse> UpdateAsync(Guid id, SaveLibraryTemplateRequest request, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        var errors = new ValidationErrors();
        var values = EmailLibraryRules.Check(request, errors);
        if (request.ExpectedUpdatedAt is null)
        {
            errors.Add("expectedUpdatedAt", "Reload the design and try again.");
        }

        errors.ThrowIfAny();
        await RequirePicturesAsync(userId, values!.BodyDoc, cancellationToken);

        switch (await library.UpdateAsync(userId, id, values, request.ExpectedUpdatedAt!.Value, cancellationToken))
        {
            case EmailLibraryWriteResult.Saved:
                break;
            case EmailLibraryWriteResult.NameTaken:
                throw NameTaken();
            case EmailLibraryWriteResult.Changed:
                throw new ConflictException(
                    "This design was changed after you opened it. Reload it to see the latest version.", "library_template_changed");
            default:
                throw NotFound();
        }

        logger.LogInformation("Site admin {UserId} edited email design {DesignId}", userId, id);
        return ToResponse(await RequireAsync(userId, id, cancellationToken));
    }

    public async Task SetPublishedAsync(Guid id, bool published, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        if (!await library.SetPublishedAsync(userId, id, published, cancellationToken))
        {
            throw NotFound();
        }

        logger.LogInformation("Site admin {UserId} set email design {DesignId} published to {Published}", userId, id, published);
    }

    public async Task DeleteAsync(Guid id, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        if (!await library.DeleteAsync(userId, id, cancellationToken))
        {
            throw NotFound();
        }

        logger.LogInformation("Site admin {UserId} deleted email design {DesignId}", userId, id);
    }

    public async Task<LibraryImageResponse> UploadImageAsync(byte[] data, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        var errors = new ValidationErrors();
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

        var id = await library.AddImageAsync(userId, contentType!, data, cancellationToken);
        logger.LogInformation("Site admin {UserId} added library picture {ImageId} ({Bytes} bytes)", userId, id, data.Length);
        return new LibraryImageResponse(id, contentType!, data.Length);
    }

    public async Task<LibraryLayoutResponse> GetLayoutAsync(Guid id, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        await RequireAsync(userId, id, cancellationToken);

        var layout = await library.GetLayoutAsync(userId, id, cancellationToken);
        if (layout is null)
        {
            return new LibraryLayoutResponse(null);
        }

        using var document = JsonDocument.Parse(layout);
        return new LibraryLayoutResponse(document.RootElement.Clone());
    }

    public async Task SaveLayoutAsync(Guid id, SaveLibraryLayoutRequest request, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        var errors = new ValidationErrors();
        if (request.Layout is not { ValueKind: JsonValueKind.Object } layout)
        {
            errors.Add("layout", "The layout is missing.");
        }
        else if (System.Text.Encoding.UTF8.GetByteCount(layout.GetRawText()) > EmailLibraryRules.MaxLayoutBytes)
        {
            errors.Add("layout", "The design is too large to keep. Remove some of it and try again.");
        }

        errors.ThrowIfAny();

        if (!await library.SetLayoutAsync(userId, id, request.Layout!.Value.GetRawText(), cancellationToken))
        {
            throw NotFound();
        }

        logger.LogInformation("Site admin {UserId} kept the layout of email design {DesignId}", userId, id);
    }

    public async Task<EmailLibraryImage> GetImageAsync(Guid id, CancellationToken cancellationToken) =>
        await library.FindImageAsync(tenant.RequireUserId(), id, cancellationToken)
        ?? throw new NotFoundException("That picture was not found.", "email_image_not_found");

    public async Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken)
    {
        var userId = tenant.RequireUserId();
        var row = await RequireAsync(userId, id, cancellationToken);

        using var document = JsonDocument.Parse(row.BodyDoc);
        var pictures = new Dictionary<Guid, string>();
        foreach (var pictureId in EmailImageRules.References(document.RootElement))
        {
            if (await library.FindImageAsync(userId, pictureId, cancellationToken) is { } picture)
            {
                pictures[pictureId] = $"data:{picture.ContentType};base64,{Convert.ToBase64String(picture.Data)}";
            }
        }

        return EmailRenderer.ToHtml(row.Subject, row.PreviewText, document.RootElement, imageSource: pictureId => pictures.GetValueOrDefault(pictureId));
    }

    /// <summary>A design may only refer to pictures the library holds.</summary>
    private async Task RequirePicturesAsync(Guid userId, string bodyDoc, CancellationToken cancellationToken)
    {
        using var document = JsonDocument.Parse(bodyDoc);
        var wanted = EmailImageRules.References(document.RootElement);
        if (wanted.Count == 0)
        {
            return;
        }

        var found = await library.ExistingImagesAsync(userId, wanted, cancellationToken);
        if (wanted.Any(pictureId => !found.Contains(pictureId)))
        {
            var errors = new ValidationErrors();
            errors.Add("bodyDoc", "A picture in the design is no longer available. Remove it and add it again.");
            errors.ThrowIfAny();
        }
    }

    private async Task<EmailLibraryRow> RequireAsync(Guid userId, Guid id, CancellationToken cancellationToken) =>
        await library.GetAsync(userId, id, cancellationToken) ?? throw NotFound();

    private static NotFoundException NotFound() => new("That design was not found.", "library_template_not_found");

    private static ConflictException NameTaken() => new("There is already a design with that name.", "library_template_exists");

    private static LibraryTemplateResponse ToResponse(EmailLibraryRow row)
    {
        using var document = JsonDocument.Parse(row.BodyDoc);
        return new LibraryTemplateResponse(
            row.Id, row.Name, row.Description, row.Subject, row.PreviewText, document.RootElement.Clone(), row.BodyText, row.IsPublished,
            row.CreatedAt, row.UpdatedAt);
    }
}
