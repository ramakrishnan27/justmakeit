using Platform.Helpers.Validation;

namespace Platform.Content.DTOs;

/// <summary>
/// The span of time the calendar shows, from the query string: <c>from</c> inclusive, <c>to</c> exclusive, as instants (the page
/// works out where its days begin in the viewer's own time zone). <c>workspaceId</c> narrows it to one product or client.
/// </summary>
public sealed record CalendarQuery(DateTimeOffset? From = null, DateTimeOffset? To = null, Guid? WorkspaceId = null)
{
    /// <summary>A month grid is at most six weeks; this leaves room for a time zone and a long month.</summary>
    public const int MaxDays = 62;

    public ValidationErrors Validate()
    {
        var errors = new ValidationErrors();
        if (From is null)
        {
            errors.Add("from", "Say where the calendar starts.");
        }

        if (To is null)
        {
            errors.Add("to", "Say where the calendar ends.");
        }

        if (From is { } from && To is { } to)
        {
            if (from >= to)
            {
                errors.Add("to", "The end of the range must be after its start.");
            }
            else if (to - from > TimeSpan.FromDays(MaxDays))
            {
                errors.Add("to", $"The range can be at most {MaxDays} days.");
            }
        }

        return errors;
    }
}

/// <summary>
/// One post on the calendar. <c>At</c> is the moment it sits on: when it was published, otherwise when it is scheduled or (for a
/// draft) planned to go out.
/// </summary>
public sealed record CalendarItemResponse(
    Guid Id,
    Guid WorkspaceId,
    string ContentType,
    string Title,
    string Excerpt,
    string Status,
    DateTimeOffset At,
    IReadOnlyList<PostListPlatform> Platforms);

/// <summary><c>Truncated</c> is true when there were more posts in the range than one answer carries.</summary>
public sealed record CalendarResponse(IReadOnlyList<CalendarItemResponse> Items, bool Truncated);

/// <summary>The date a draft is meant to go out. It does not schedule anything.</summary>
public sealed record PlannedDateRequest(DateTimeOffset? PlannedAt);
