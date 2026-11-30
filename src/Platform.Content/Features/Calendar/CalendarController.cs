using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Content.DTOs;
using Platform.Content.Interfaces;
using Platform.Helpers.Constants;

namespace Platform.Content.Features.Calendar;

/// <summary>
/// The content calendar. Reading needs <c>calendar.view</c> (and the service asks for <c>contentstudio.view</c> too); moving a
/// draft's planned date needs <c>contentstudio.create</c>. Nothing is cached.
/// </summary>
[ApiController]
[Route("v1/content/calendar")]
[Produces("application/json")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class CalendarController(ICalendarService calendar) : ControllerBase
{
    /// <summary>The posts with a date from <c>from</c> (inclusive) to <c>to</c> (exclusive), earliest first.</summary>
    [HttpGet]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.CalendarView)]
    [ProducesResponseType<CalendarResponse>(StatusCodes.Status200OK)]
    public async Task<ActionResult<CalendarResponse>> List([FromQuery] CalendarQuery query, CancellationToken cancellationToken) =>
        Ok(await calendar.ListAsync(query, cancellationToken));

    /// <summary>Moves the date a draft is meant to go out. It does not schedule it.</summary>
    [HttpPut("posts/{id:guid}/planned-date")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContentStudioCreate)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> SetPlannedDate(Guid id, [FromBody] PlannedDateRequest request, CancellationToken cancellationToken)
    {
        await calendar.SetPlannedDateAsync(id, request, cancellationToken);
        return NoContent();
    }
}
