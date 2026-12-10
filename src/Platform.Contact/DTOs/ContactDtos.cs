using Platform.Contact.Models;
using Platform.Helpers.Validation;

namespace Platform.Contact.DTOs;

/// <summary>The contact list of one product or client, from the query string.</summary>
public sealed record ContactListQuery(
    Guid? WorkspaceId = null,
    string? Status = null,
    string? Search = null,
    int Page = 1,
    int PageSize = ContactListQuery.DefaultPageSize)
{
    public const int DefaultPageSize = 25;
    public const int MaxPageSize = 100;
    public const int MaxSearch = 200;

    public ValidationErrors Validate()
    {
        var errors = new ValidationErrors();
        if (WorkspaceId is null || WorkspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        if (Status is not null && !ContactStatuses.All.Contains(Status))
        {
            errors.Add("status", "That is not a contact status.");
        }

        if (Search?.Length > MaxSearch)
        {
            errors.Add("search", $"The search must be at most {MaxSearch} characters.");
        }

        if (Page < 1 || Page > 100_000)
        {
            errors.Add("page", "The page must be 1 or more.");
        }

        if (PageSize < 1 || PageSize > MaxPageSize)
        {
            errors.Add("pageSize", $"The page size must be from 1 to {MaxPageSize}.");
        }

        return errors;
    }
}

public sealed record ContactResponse(
    Guid Id,
    Guid WorkspaceId,
    string Name,
    string Email,
    string Mobile,
    string Location,
    string ProductName,
    string ClientName,
    string Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record ContactListResponse(
    IReadOnlyList<ContactResponse> Items,
    int Page,
    int PageSize,
    int TotalCount,
    int TotalPages);

/// <summary>
/// What the form sends to add or change one contact. Only the name is required: anything else may be left out or empty. When editing,
/// the whole contact is sent and what is left out is cleared, except the status, which then stays. The organization is never sent: it
/// is the signed-in one.
/// </summary>
public sealed class SaveContactRequest
{
    /// <summary>The product or client the contact belongs to. Required when adding; ignored when editing (a contact stays where it is).</summary>
    public Guid? WorkspaceId { get; init; }

    public string? Name { get; init; }
    public string? Email { get; init; }
    public string? Mobile { get; init; }
    public string? Location { get; init; }
    public string? ProductName { get; init; }
    public string? ClientName { get; init; }
    public string? Status { get; init; }

    /// <summary>The <c>updatedAt</c> the page loaded. Required when editing: a different value means someone else saved first (409).</summary>
    public DateTimeOffset? ExpectedUpdatedAt { get; init; }
}

/// <param name="Row">The row of the file, counting the header as row 1.</param>
/// <param name="Message">What is wrong with it.</param>
public sealed record ContactRowProblem(int Row, string Message);

/// <param name="Added">Contacts that were new.</param>
/// <param name="Updated">Contacts that were already there: the same email address, or without one the same name and mobile number.</param>
/// <param name="Rejected">Rows that were not imported.</param>
/// <param name="Problems">Why, for the first of the rejected rows.</param>
public sealed record ContactImportResponse(int Added, int Updated, int Rejected, IReadOnlyList<ContactRowProblem> Problems);
