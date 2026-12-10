using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Helpers.Constants;

namespace Platform.Email.Controllers;

/// <summary>
/// The platform's ready-made email designs, for a member who starts a new template: the published ones, a preview, and a copy into a
/// product or client. Who may is whoever may write an email template (<c>emailtemplates.manage</c>): the policy here is the baseline one
/// and the service and every database function ask for the permission. Nothing sends mail and nothing is saved by a copy.
/// </summary>
[ApiController]
[Route("v1/email/library")]
[Produces("application/json")]
[Authorize(Policy = PolicyNames.CanRead)]
public sealed class EmailLibraryController(IEmailLibraryCatalogService library) : ControllerBase
{
    [HttpGet]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<IReadOnlyList<LibraryDesignResponse>>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List(CancellationToken cancellationToken) => Ok(await library.ListAsync(cancellationToken));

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

    /// <summary>
    /// Copies the design's pictures into the product or client and answers the design as the start of a template. Nothing is saved: the
    /// editor saves it as it saves any template. A POST, because it adds rows.
    /// </summary>
    [HttpPost("{id:guid}/copy")]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<LibraryCopyResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Copy(Guid id, [FromBody] CopyLibraryDesignRequest request, CancellationToken cancellationToken) =>
        Ok(await library.CopyAsync(id, request, cancellationToken));
}
