using Platform.Content.DTOs;
using Platform.Content.Entities;

namespace Platform.Content.Interfaces;

/// <summary>One post that has a date in the range, as the repository reads it.</summary>
public sealed class CalendarRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string ContentType { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Excerpt { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public DateTimeOffset At { get; set; }
}

public sealed record CalendarRows(IReadOnlyList<CalendarRow> Posts, IReadOnlyList<PostPlatformSummary> Platforms);

/// <summary>
/// The calendar's reads and its one write. Every method opens a connection for the given organization and user (row-level
/// security), and leaves out the posts of a deleted workspace.
/// </summary>
public interface ICalendarRepository
{
    /// <summary>
    /// The posts that are not archived and whose date (published, otherwise scheduled or planned) is in <c>[from, to)</c>, earliest
    /// first, at most <paramref name="limit"/>.
    /// </summary>
    Task<CalendarRows> ListAsync(
        Guid agencyId, Guid userId, Guid? workspaceId, DateTimeOffset from, DateTimeOffset to, int limit, CancellationToken cancellationToken);

    /// <summary>Sets the planned date of a post that is still a draft. False when it is not (or is gone).</summary>
    Task<bool> SetPlannedDateAsync(Guid agencyId, Guid userId, Guid postId, DateTimeOffset plannedAt, CancellationToken cancellationToken);
}

public interface ICalendarService
{
    Task<CalendarResponse> ListAsync(CalendarQuery query, CancellationToken cancellationToken);

    Task SetPlannedDateAsync(Guid postId, PlannedDateRequest request, CancellationToken cancellationToken);
}
