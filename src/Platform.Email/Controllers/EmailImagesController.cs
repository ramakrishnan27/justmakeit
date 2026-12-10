using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Services;
using Platform.Helpers.Constants;

namespace Platform.Email.Controllers;

/// <summary>
/// The pictures of emails: the editor uploads one and the document refers to it by id; the editor and nothing else reads it back. Who may
/// use these is whoever may write (or see) an email template or a campaign: two permissions, so the policy is the baseline one and the
/// service asks for the pair. Not public: a recipient never loads a picture from here, it travels inside the message.
/// </summary>
[ApiController]
[Route("v1/email/images")]
public sealed class EmailImagesController(IEmailImageService images) : ControllerBase
{
    /// <summary>One picture and a few fields of the form.</summary>
    private const long MaxRequestBytes = EmailImageRules.MaxBytes + 64 * 1024;

    [HttpPost]
    [Authorize(Policy = PolicyNames.CanRead)]
    [Consumes("multipart/form-data")]
    [RequestSizeLimit(MaxRequestBytes)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailImageResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Upload([FromForm] UploadEmailImageForm form, CancellationToken cancellationToken)
    {
        var data = await FormFiles.ReadPictureAsync(form.File, cancellationToken);
        var created = await images.UploadAsync(form.WorkspaceId, data, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, created);
    }

    /// <summary>
    /// The picture, as the type it was found to be. The sign-in cookie reaches this request (the editor is on the same site), and nothing
    /// else does: a sandbox and no sniffing keep the bytes from ever being anything but a picture.
    /// </summary>
    [HttpGet("{id:guid}")]
    [Authorize(Policy = PolicyNames.CanRead)]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid id, CancellationToken cancellationToken)
    {
        var image = await images.GetAsync(id, cancellationToken);

        Response.Headers.XContentTypeOptions = "nosniff";
        Response.Headers.ContentSecurityPolicy = "default-src 'none'; sandbox";
        // Not cached: the browser keeps its cache across sign-ins, so a cached picture would be shown to the next person at the same
        // computer without asking the server who they are. The editor reads a handful of pictures, so nothing is lost.
        Response.Headers.CacheControl = "no-store";
        return File(image.Data, image.ContentType);
    }
}
