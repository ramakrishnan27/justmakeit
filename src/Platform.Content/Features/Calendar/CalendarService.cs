using Microsoft.Extensions.Logging;
using Platform.Content.Data;
using Platform.Content.DTOs;
using Platform.Content.Enums;
using Platform.Content.Features.Scheduling;
using Platform.Content.Interfaces;
using Platform.Content.Services;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Content.Features.Calendar;

/// <summary>
/// The content calendar: the posts that have a date in a span of time, and moving the planned date of a draft. Moving a scheduled
/// post is <see cref="SchedulingService"/>'s work (it needs <c>contentstudio.publish</c>), not this one's.
/// </summary>
public sealed class CalendarService(
    ICalendarRepository calendar,
    IContentPostRepository posts,
    ITenantContext tenant,
    TimeProvider time,
    ILogger<CalendarService> logger) : ICalendarService
{
    /// <summary>The most posts one answer carries.</summary>
    public const int MaxItems = 1000;

    public async Task<CalendarResponse> ListAsync(CalendarQuery query, CancellationToken cancellationToken)
    {
        // Opening the calendar is one permission; what is on it is content, which is another.
        var (agencyId, userId) = ContentAccess.Require(tenant, PermissionKeys.CalendarView, "open the calendar");
        ContentAccess.Require(tenant, PermissionKeys.ContentStudioView, "see content");
        query.Validate().ThrowIfAny();

        // One more than is sent, to know whether anything was left out. PostgreSQL stores instants, so both ends go in as UTC.
        var rows = await calendar.ListAsync(
            agencyId, userId, query.WorkspaceId, query.From!.Value.ToUniversalTime(), query.To!.Value.ToUniversalTime(), MaxItems + 1, cancellationToken);

        var platforms = rows.Platforms.ToLookup(p => p.PostId, p => new PostListPlatform(p.Platform, p.PublishStatus));
        var items = rows.Posts
            .Take(MaxItems)
            .Select(p => new CalendarItemResponse(
                p.Id, p.WorkspaceId, p.ContentType, p.Title, p.Excerpt, p.Status, p.At, platforms[p.Id].ToList()))
            .ToList();

        return new CalendarResponse(items, rows.Posts.Count > MaxItems);
    }

    public async Task SetPlannedDateAsync(Guid postId, PlannedDateRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = ContentAccess.Require(tenant, PermissionKeys.ContentStudioCreate, "edit content");

        var now = time.GetUtcNow();
        var errors = new ValidationErrors();
        if (request.PlannedAt is null)
        {
            errors.Add("plannedAt", "Choose a date and time.");
        }
        else if (request.PlannedAt < now)
        {
            errors.Add("plannedAt", "Choose a time in the future.");
        }
        else if (request.PlannedAt > now + SchedulingService.MaximumLead)
        {
            errors.Add("plannedAt", "Choose a time within the next year.");
        }

        errors.ThrowIfAny();

        var post = await posts.GetAsync(agencyId, userId, postId, cancellationToken)
                   ?? throw new NotFoundException("That post was not found.", "post_not_found");
        if (DbEnum<ContentStatus>.Parse(post.Post.Status) != ContentStatus.Draft
            || !await calendar.SetPlannedDateAsync(agencyId, userId, postId, request.PlannedAt!.Value.ToUniversalTime(), cancellationToken))
        {
            throw new ConflictException("Only a draft can be given a new planned date.", "invalid_transition");
        }

        logger.LogInformation("User {UserId} changed the planned date of post {PostId}", userId, postId);
    }
}
