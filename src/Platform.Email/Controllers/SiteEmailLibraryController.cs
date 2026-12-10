using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Services;
using Platform.Helpers.Constants;
using Platform.Helpers.Validation;

namespace Platform.Email.Controllers;

/// <summary>
/// The Site admin's library of ready-made email designs and their pictures. Every route needs the <see cref="PolicyNames.SiteAdmin"/>
/// policy (and every database function checks again). Nothing here sends mail. Answers are not cached, picture bytes included: the
/// browser keeps its cache across sign-ins.
/// </summary>
[ApiController]
[Route("v1/site/email-library")]
[Produces("application/json")]
[Authorize(Policy = PolicyNames.SiteAdmin)]
public sealed class SiteEmailLibraryController(IEmailLibraryAdminService library) : ControllerBase
{
    /// <summary>One picture and a few fields of the form.</summary>
    private const long MaxRequestBytes = EmailImageRules.MaxBytes + 64 * 1024;

    /// <summary>A layout is at most 700 KB of JSON (EmailLibraryRules.MaxLayoutBytes); the body is a little larger than that.</summary>
    private const long MaxLayoutRequestBytes = 1_100_000;

    [HttpGet]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<IReadOnlyList<LibraryTemplateListItemResponse>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken cancellationToken) => Ok(await library.ListAsync(cancellationToken));

    [HttpGet("{id:guid}")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<LibraryTemplateResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid id, CancellationToken cancellationToken) => Ok(await library.GetAsync(id, cancellationToken));

    [HttpPost]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<LibraryTemplateResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create([FromBody] SaveLibraryTemplateRequest request, CancellationToken cancellationToken) =>
        StatusCode(StatusCodes.Status201Created, await library.CreateAsync(request, cancellationToken));

    [HttpPut("{id:guid}")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<LibraryTemplateResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(Guid id, [FromBody] SaveLibraryTemplateRequest request, CancellationToken cancellationToken) =>
        Ok(await library.UpdateAsync(id, request, cancellationToken));

    [HttpPut("{id:guid}/published")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SetPublished(Guid id, [FromBody] SetLibraryPublishedRequest request, CancellationToken cancellationToken)
    {
        if (request.IsPublished is null)
        {
            var errors = new ValidationErrors();
            errors.Add("isPublished", "Say whether the design is published.");
            errors.ThrowIfAny();
        }

        await library.SetPublishedAsync(id, request.IsPublished!.Value, cancellationToken);
        return NoContent();
    }

    [HttpDelete("{id:guid}")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Delete(Guid id, CancellationToken cancellationToken)
    {
        await library.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    /// <summary>The design as the email it would be, in a page of its own for a sandboxed frame (the same inert page as a template's).</summary>
    [HttpGet("{id:guid}/preview")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [Produces("text/html")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Preview(Guid id, CancellationToken cancellationToken)
    {
        var html = await library.PreviewAsync(id, cancellationToken);

        Response.Headers.ContentSecurityPolicy = EmailTemplatesController.PreviewPolicy;
        Response.Headers.XContentTypeOptions = "nosniff";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        return Content(html, "text/html; charset=utf-8");
    }

    /// <summary>The canvas layout of a design, for the Site admin's editor to open again. <c>layout</c> is null when it has none.</summary>
    [HttpGet("{id:guid}/layout")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<LibraryLayoutResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> GetLayout(Guid id, CancellationToken cancellationToken) => Ok(await library.GetLayoutAsync(id, cancellationToken));

    [HttpPut("{id:guid}/layout")]
    [RequestSizeLimit(MaxLayoutRequestBytes)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SaveLayout(Guid id, [FromBody] SaveLibraryLayoutRequest request, CancellationToken cancellationToken)
    {
        await library.SaveLayoutAsync(id, request, cancellationToken);
        return NoContent();
    }

    [HttpPost("images")]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(MaxRequestBytes)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<LibraryImageResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> UploadImage([FromForm] UploadLibraryImageForm form, CancellationToken cancellationToken)
    {
        var data = await FormFiles.ReadPictureAsync(form.File, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, await library.UploadImageAsync(data, cancellationToken));
    }

    /// <summary>The picture, as the type it was found to be, for the Site admin's editor.</summary>
    [HttpGet("images/{id:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Image(Guid id, CancellationToken cancellationToken)
    {
        var image = await library.GetImageAsync(id, cancellationToken);

        Response.Headers.XContentTypeOptions = "nosniff";
        Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
        Response.Headers.CacheControl = "no-store";
        return File(image.Data, image.ContentType);
    }
}
