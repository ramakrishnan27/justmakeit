using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.Interfaces;
using Platform.Helpers.Utilities;

namespace Platform.Email.Controllers;

/// <summary>
/// What the picture and the links of a campaign email point at, for people who have no account. The signed token is the only proof.
/// A link goes only to the address stored for it, never to anything in the request. The paths carry the token, so they are never
/// logged.
/// </summary>
[ApiController]
[AllowAnonymous]
[Route("t")]
[ApiExplorerSettings(IgnoreApi = true)]
public sealed class TrackingController(ITrackingRepository tracking, ITrackingTokens tokens) : ControllerBase
{
    /// <summary>The invisible picture. It is answered whatever the token, so a bad one does not show as a broken picture.</summary>
    [HttpGet("o/{token}")]
    public async Task<FileContentResult> Open(string token, CancellationToken cancellationToken)
    {
        if (tokens.TryReadOpen(token, out var agencyId, out var deliveryId))
        {
            await tracking.RecordOpenAsync(agencyId, deliveryId, cancellationToken);
        }

        NoTrace();
        return File(TrackingPixel.Gif.ToArray(), TrackingPixel.ContentType);
    }

    [HttpGet("c/{token}")]
    public async Task<IActionResult> Click(string token, CancellationToken cancellationToken)
    {
        NoTrace();
        if (!tokens.TryReadClick(token, out var agencyId, out var deliveryId, out var linkId)
            || await tracking.FollowAsync(agencyId, deliveryId, linkId, cancellationToken) is not { } url
            || !Uri.TryCreate(url, UriKind.Absolute, out var address))
        {
            return new ContentResult
            {
                StatusCode = 404,
                ContentType = "text/plain; charset=utf-8",
                Content = "This link is not valid. Use the link in the email, as it was sent to you."
            };
        }

        // The escaped form: a header cannot carry other characters.
        return Redirect(address.AbsoluteUri);
    }

    private void NoTrace()
    {
        Response.Headers.CacheControl = "no-store";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        Response.Headers.XContentTypeOptions = "nosniff";
    }
}
