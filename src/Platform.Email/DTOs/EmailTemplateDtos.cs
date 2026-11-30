using System.Text.Json;
using Platform.Helpers.Validation;

namespace Platform.Email.DTOs;

/// <summary>
/// What the editor sends to save a template. Every reference property is nullable so a missing field is reported as a field error in
/// the API's own problem format. The plain text is never sent: the server derives it from <see cref="BodyDoc"/>.
/// </summary>
public sealed class SaveEmailTemplateRequest
{
    /// <summary>The product or client the template belongs to. Required when adding; ignored when editing (a template stays where it is).</summary>
    public Guid? WorkspaceId { get; init; }

    /// <summary>What the template is called in this app. Not part of the email.</summary>
    public string? Name { get; init; }

    public string? Subject { get; init; }

    /// <summary>The line a mail client shows after the subject in the inbox. May be empty.</summary>
    public string? PreviewText { get; init; }

    /// <summary>The editor's document (a ProseMirror JSON object), checked against the same allowlist as Content Studio's.</summary>
    public JsonElement? BodyDoc { get; init; }

    /// <summary>The <c>updatedAt</c> the page loaded. Required when editing: a different value means someone else saved first (409).</summary>
    public DateTimeOffset? ExpectedUpdatedAt { get; init; }
}

/// <summary>The list's filters, from the query string. Everything is optional.</summary>
public sealed record EmailTemplateListQuery(Guid? WorkspaceId = null, int Page = 1, int PageSize = EmailTemplateListQuery.DefaultPageSize)
{
    public const int DefaultPageSize = 24;
    public const int MaxPageSize = 100;

    public ValidationErrors Validate()
    {
        var errors = new ValidationErrors();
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

public sealed record EmailTemplateResponse(
    Guid Id,
    Guid WorkspaceId,
    string Name,
    string Subject,
    string PreviewText,
    JsonElement BodyDoc,
    string BodyText,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

public sealed record EmailTemplateListItemResponse(
    Guid Id,
    Guid WorkspaceId,
    string Name,
    string Subject,
    string PreviewText,
    string Excerpt,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

/// <param name="Items">The templates, most recently changed first.</param>
/// <param name="Page">The page asked for.</param>
/// <param name="PageSize">How many a page holds.</param>
/// <param name="TotalCount">How many match.</param>
/// <param name="TotalPages">How many pages they make.</param>
/// <param name="EmailEnabled">Whether the Site admin enabled Email for the organization: adding and changing need it.</param>
public sealed record EmailTemplateListResponse(
    IReadOnlyList<EmailTemplateListItemResponse> Items,
    int Page,
    int PageSize,
    int TotalCount,
    int TotalPages,
    bool EmailEnabled);
