namespace Platform.Contact.Models;

/// <summary>The statuses the contacts table allows (020_campaigns.sql). A test compares them with the script.</summary>
public static class ContactStatuses
{
    public const string Active = "active";

    public static readonly IReadOnlyList<string> All = [Active, "inactive", "unsubscribed"];
}

/// <summary>A customer as it is listed. What the customer does not have is an empty string.</summary>
public sealed class ContactRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string FullName { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string Mobile { get; set; } = string.Empty;
    public string Location { get; set; } = string.Empty;
    public string ProductName { get; set; } = string.Empty;
    public string ClientName { get; set; } = string.Empty;
    public string Status { get; set; } = ContactStatuses.Active;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed record ContactPage(IReadOnlyList<ContactRow> Items, int TotalCount);

/// <summary>
/// One checked contact, from a row of a file or from the form. Only the name is always there; anything else that was not given is
/// null. A null status means "as it is" for an existing contact and active for a new one.
/// </summary>
public sealed record ContactValues(
    string FullName,
    string? Email,
    string? Mobile,
    string? Location,
    string? ProductName,
    string? ClientName,
    string? Status);

/// <summary>A stored contact as far as telling whether a row of a file is the same person.</summary>
public sealed class ContactKeyRow
{
    public Guid Id { get; set; }
    public string FullName { get; set; } = string.Empty;
    public string Email { get; set; } = string.Empty;
    public string Mobile { get; set; } = string.Empty;
}

/// <summary>
/// What makes two entries the same customer: the email address, or, for someone without one, the name (in any letter case) together
/// with the mobile number.
/// </summary>
public static class ContactIdentity
{
    // The parts of a name and a number cannot hold a line break (ContactRules), so it separates them safely.
    public static string Of(string fullName, string? email, string? mobile) =>
        string.IsNullOrEmpty(email) ? $"n:{fullName.ToLowerInvariant()}\n{mobile}" : $"e:{email}";

    /// <summary>
    /// Sorts the rows of a file into those that change a stored contact and those that are new. <paramref name="stored"/> is read most
    /// recently changed first: when several stored contacts are the same customer, the first one is changed.
    /// </summary>
    public static (IReadOnlyList<(Guid Id, ContactValues Values)> Changed, IReadOnlyList<ContactValues> New) Sort(
        IEnumerable<ContactKeyRow> stored, IReadOnlyList<ContactValues> rows)
    {
        var ids = new Dictionary<string, Guid>(StringComparer.Ordinal);
        foreach (var contact in stored)
        {
            ids.TryAdd(Of(contact.FullName, contact.Email, contact.Mobile), contact.Id);
        }

        var changed = new List<(Guid, ContactValues)>();
        var added = new List<ContactValues>();
        foreach (var row in rows)
        {
            if (ids.TryGetValue(Of(row.FullName, row.Email, row.Mobile), out var id))
            {
                changed.Add((id, row));
            }
            else
            {
                added.Add(row);
            }
        }

        return (changed, added);
    }
}

public sealed record ContactImportCounts(int Added, int Updated);

public enum ContactWriteResult
{
    Saved,
    WorkspaceNotFound,

    /// <summary>The product or client already has another contact with that email address.</summary>
    EmailTaken,

    /// <summary>Someone saved the contact after the caller read it.</summary>
    Changed,
    NotFound
}
