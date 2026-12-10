using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Services;
using Platform.Helpers.Constants;

namespace Platform.Email.Controllers;

/// <summary>
/// The email templates of each product or client. Reading and previewing needs <c>emailtemplates.view</c>; adding, changing, copying
/// and deleting needs <c>emailtemplates.manage</c>. Nothing here sends mail.
/// </summary>
[ApiController]
[Route("v1/email/templates")]
[Produces("application/json")]
public sealed class EmailTemplatesController(IEmailTemplateService templates, IEmailLayoutService layouts) : ControllerBase
{
    /// <summary>
    /// The preview is the email's HTML in a page of its own, shown by the app in a sandboxed frame. The policy lets it use its own
    /// inline styles and the pictures of the email itself (as data: addresses) and nothing else: no script, no request, no form; and <c>sandbox</c> keeps it inert even if the
    /// address is opened by itself.
    /// </summary>
    public const string PreviewPolicy =
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox";

    [HttpGet]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesView)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailTemplateListResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] EmailTemplateListQuery query, CancellationToken cancellationToken) =>
        Ok(await templates.ListAsync(query, cancellationToken));

    [HttpGet("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesView)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailTemplateResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid id, CancellationToken cancellationToken) =>
        Ok(await templates.GetAsync(id, cancellationToken));

    [HttpPost]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailTemplateResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create([FromBody] SaveEmailTemplateRequest request, CancellationToken cancellationToken)
    {
        var created = await templates.CreateAsync(request, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, created);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailTemplateResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(Guid id, [FromBody] SaveEmailTemplateRequest request, CancellationToken cancellationToken) =>
        Ok(await templates.UpdateAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/duplicate")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailTemplateResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Duplicate(Guid id, CancellationToken cancellationToken)
    {
        var copy = await templates.DuplicateAsync(id, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, copy);
    }

    [HttpDelete("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Delete(Guid id, CancellationToken cancellationToken)
    {
        await templates.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    /// <summary>The canvas of a template drawn with the canvas editor, to open again. <c>layout</c> is null for one written as text.</summary>
    [HttpGet("{id:guid}/layout")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesView)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailLayoutResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> GetLayout(Guid id, CancellationToken cancellationToken) =>
        Ok(await layouts.GetTemplateLayoutAsync(id, cancellationToken));

    [HttpPut("{id:guid}/layout")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesManage)]
    [RequestSizeLimit(EmailLibraryRules.MaxLayoutRequestBytes)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SaveLayout(Guid id, [FromBody] SaveEmailLayoutRequest request, CancellationToken cancellationToken)
    {
        await layouts.SaveTemplateLayoutAsync(id, request, cancellationToken);
        return NoContent();
    }

    [HttpGet("{id:guid}/preview")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailTemplatesView)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [Produces("text/html")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Preview(Guid id, CancellationToken cancellationToken)
    {
        var html = await templates.PreviewAsync(id, cancellationToken);

        Response.Headers.ContentSecurityPolicy = PreviewPolicy;
        Response.Headers.XContentTypeOptions = "nosniff";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        return Content(html, "text/html; charset=utf-8");
    }
}
