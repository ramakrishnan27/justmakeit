using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Services;
using Platform.Helpers.Constants;

namespace Platform.Email.Controllers;

/// <summary>
/// The campaigns of each product or client. Reading needs <c>campaigns.view</c>; writing drafts <c>campaigns.create</c>; scheduling
/// and unscheduling <c>campaigns.schedule</c>. Nothing here sends anything.
/// </summary>
[ApiController]
[Route("v1/campaigns")]
[Produces("application/json")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class CampaignsController(ICampaignService campaigns, IEmailLayoutService layouts) : ControllerBase
{
    [HttpGet]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [ProducesResponseType<CampaignListResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] CampaignListQuery query, CancellationToken cancellationToken) =>
        Ok(await campaigns.ListAsync(query, cancellationToken));

    /// <summary>The campaigns with a time from <c>from</c> (inclusive) to <c>to</c> (exclusive), for the content calendar.</summary>
    [HttpGet("calendar")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [ProducesResponseType<CampaignCalendarResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Calendar([FromQuery] CampaignCalendarQuery query, CancellationToken cancellationToken) =>
        Ok(await campaigns.CalendarAsync(query, cancellationToken));

    /// <summary>Moves the time a draft is planned for. It does not schedule it.</summary>
    [HttpPut("{id:guid}/planned-date")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SetPlannedDate(
        Guid id, [FromBody] CampaignTimeRequest request, CancellationToken cancellationToken)
    {
        await campaigns.SetPlannedDateAsync(id, request, cancellationToken);
        return NoContent();
    }

    /// <summary>Moves a scheduled campaign to another time.</summary>
    [HttpPut("{id:guid}/scheduled-time")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsSchedule)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Reschedule(Guid id, [FromBody] CampaignTimeRequest request, CancellationToken cancellationToken)
    {
        await campaigns.RescheduleAsync(id, request, cancellationToken);
        return NoContent();
    }

    [HttpGet("audience")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [ProducesResponseType<AudienceOptionsResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Audience([FromQuery] Guid? workspaceId, CancellationToken cancellationToken) =>
        Ok(await campaigns.AudienceOptionsAsync(workspaceId, cancellationToken));

    [HttpPost("audience/count")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [ProducesResponseType<AudienceCountResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> CountAudience([FromBody] AudienceCountRequest request, CancellationToken cancellationToken) =>
        Ok(await campaigns.CountAudienceAsync(request, cancellationToken));

    [HttpGet("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [ProducesResponseType<CampaignResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Get(Guid id, CancellationToken cancellationToken) =>
        Ok(await campaigns.GetAsync(id, cancellationToken));

    /// <summary>Who the campaign was sent to and what they did. It names the recipients, so it needs both permissions.</summary>
    [HttpGet("{id:guid}/log")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsView)]
    [ProducesResponseType<CampaignLogResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Log(
        Guid id, [FromQuery] CampaignLogQuery query, [FromServices] ICampaignLogService log, CancellationToken cancellationToken) =>
        Ok(await log.GetAsync(id, query, cancellationToken));

    [HttpPost]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate)]
    [ProducesResponseType<CampaignResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create([FromBody] SaveCampaignRequest request, CancellationToken cancellationToken)
    {
        var created = await campaigns.CreateAsync(request, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, created);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate)]
    [ProducesResponseType<CampaignResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(Guid id, [FromBody] SaveCampaignRequest request, CancellationToken cancellationToken) =>
        Ok(await campaigns.UpdateAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/duplicate")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate)]
    [ProducesResponseType<CampaignResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Duplicate(Guid id, CancellationToken cancellationToken)
    {
        var copy = await campaigns.DuplicateAsync(id, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, copy);
    }

    [HttpDelete("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Delete(Guid id, CancellationToken cancellationToken)
    {
        await campaigns.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpPost("{id:guid}/schedule")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsSchedule)]
    [ProducesResponseType<CampaignResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Schedule(Guid id, [FromBody] ScheduleCampaignRequest request, CancellationToken cancellationToken) =>
        Ok(await campaigns.ScheduleAsync(id, request, cancellationToken));

    [HttpPost("{id:guid}/unschedule")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsSchedule)]
    [ProducesResponseType<CampaignResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Unschedule(Guid id, CancellationToken cancellationToken) =>
        Ok(await campaigns.UnscheduleAsync(id, cancellationToken));

    /// <summary>The canvas of a campaign drawn with the canvas editor, to open again. <c>layout</c> is null for one written as text.</summary>
    [HttpGet("{id:guid}/layout")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [ProducesResponseType<EmailLayoutResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> GetLayout(Guid id, CancellationToken cancellationToken) =>
        Ok(await layouts.GetCampaignLayoutAsync(id, cancellationToken));

    [HttpPut("{id:guid}/layout")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsCreate)]
    [RequestSizeLimit(EmailLibraryRules.MaxLayoutRequestBytes)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SaveLayout(Guid id, [FromBody] SaveEmailLayoutRequest request, CancellationToken cancellationToken)
    {
        await layouts.SaveCampaignLayoutAsync(id, request, cancellationToken);
        return NoContent();
    }

    [HttpGet("{id:guid}/preview")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CampaignsView)]
    [Produces("text/html")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<IActionResult> Preview(Guid id, CancellationToken cancellationToken)
    {
        var html = await campaigns.PreviewAsync(id, cancellationToken);

        // The same inert page, with the same policy, as the email template preview.
        Response.Headers.ContentSecurityPolicy = EmailTemplatesController.PreviewPolicy;
        Response.Headers.XContentTypeOptions = "nosniff";
        Response.Headers["Referrer-Policy"] = "no-referrer";
        return Content(html, "text/html; charset=utf-8");
    }
}
