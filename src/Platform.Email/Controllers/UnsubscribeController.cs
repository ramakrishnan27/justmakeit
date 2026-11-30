using System.Net;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;
using Platform.Email.Interfaces;

namespace Platform.Email.Controllers;

/// <summary>
/// The page behind the unsubscribe link of a campaign email, for people who have no account. Opening the link changes nothing (mail
/// scanners open links): the button, or a mail client's one-click POST, does. The link is the only proof, and it is signed. The path
/// carries it, so it is never logged.
/// </summary>
[ApiController]
[AllowAnonymous]
[Route("u")]
[ApiExplorerSettings(IgnoreApi = true)]
public sealed class UnsubscribeController(
    ISuppressionRepository suppressions, IUnsubscribeTokens tokens, ILogger<UnsubscribeController> logger) : ControllerBase
{
    private const string InvalidText = "This unsubscribe link is not valid. Use the link in the email, as it was sent to you.";

    [HttpGet("{token}")]
    public async Task<ContentResult> Ask(string token, CancellationToken cancellationToken)
    {
        if (!tokens.TryRead(token, out var agencyId, out var deliveryId)
            || await suppressions.FindAddressAsync(agencyId, deliveryId, cancellationToken) is not { } address)
        {
            return Page(StatusCodes.Status404NotFound, "Link not valid", $"<p>{InvalidText}</p>");
        }

        // The form posts to its own address.
        return Page(
            StatusCodes.Status200OK,
            "Unsubscribe",
            $"<p>Stop sending email to <strong>{WebUtility.HtmlEncode(Mask(address))}</strong>?</p>"
            + "<form method=\"post\"><button type=\"submit\">Unsubscribe</button></form>");
    }

    [HttpPost("{token}")]
    public async Task<ContentResult> Confirm(string token, CancellationToken cancellationToken)
    {
        if (!tokens.TryRead(token, out var agencyId, out var deliveryId)
            || !await suppressions.UnsubscribeAsync(agencyId, deliveryId, cancellationToken))
        {
            return Page(StatusCodes.Status404NotFound, "Link not valid", $"<p>{InvalidText}</p>");
        }

        logger.LogInformation("The recipient of delivery {DeliveryId} unsubscribed", deliveryId);
        return Page(StatusCodes.Status200OK, "You are unsubscribed", "<p>You will not receive these emails again.</p>");
    }

    /// <summary>Enough for the owner to recognise, not enough to harvest from a forwarded email.</summary>
    internal static string Mask(string address)
    {
        var at = address.IndexOf('@');
        return at <= 0 ? "this address" : $"{address[0]}***{address[at..]}";
    }

    private ContentResult Page(int status, string title, string body)
    {
        var headers = Response.Headers;
        headers.CacheControl = "no-store";
        headers.ContentSecurityPolicy = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
        headers["Referrer-Policy"] = "no-referrer";
        headers.XContentTypeOptions = "nosniff";

        return new ContentResult
        {
            StatusCode = status,
            ContentType = "text/html; charset=utf-8",
            Content =
                "<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta name=\"robots\" content=\"noindex\">"
                + $"<title>{title}</title>"
                + "<style>body{margin:0;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;background:#fbfaf6;color:#1a1d21;text-align:center}"
                + "main{max-width:420px;margin:0 auto}button{font:inherit;padding:12px 24px;border:0;border-radius:12px;background:#1f7a55;color:#fff;cursor:pointer}"
                + "p{line-height:1.5;overflow-wrap:anywhere}</style></head>"
                + $"<body><main><h1>{title}</h1>{body}</main></body></html>\n"
        };
    }
}
