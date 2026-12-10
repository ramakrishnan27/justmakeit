using System.Text.Json;

namespace Platform.Email.DTOs;

/// <summary>What the Site admin sends to save a design. Every reference property is nullable so a missing field is a field error.</summary>
public sealed class SaveLibraryTemplateRequest
{
    public string? Name { get; init; }

    /// <summary>What the design is for, shown on its card. May be empty.</summary>
    public string? Description { get; init; }

    public string? Subject { get; init; }

    public string? PreviewText { get; init; }

    public JsonElement? BodyDoc { get; init; }

    /// <summary>When adding: whether members see it at once. Default yes. Ignored when editing (publishing has its own call).</summary>
    public bool? IsPublished { get; init; }

    /// <summary>The <c>updatedAt</c> the page loaded. Required when editing: a different value means someone saved first (409).</summary>
    public DateTimeOffset? ExpectedUpdatedAt { get; init; }
}

/// <summary>The canvas of a design as its editor saved it. The server keeps it as it is (an object, within <c>EmailLibraryRules.MaxLayoutBytes</c>) and never reads into it.</summary>
public sealed class SaveLibraryLayoutRequest
{
    public JsonElement? Layout { get; init; }
}

/// <summary>The layout of a design, or null for one the canvas editor never saved.</summary>
public sealed record LibraryLayoutResponse(JsonElement? Layout);

public sealed class SetLibraryPublishedRequest
{
    public bool? IsPublished { get; init; }
}

public sealed record LibraryTemplateListItemResponse(
    Guid Id, string Name, string Description, string Subject, string PreviewText, bool IsPublished, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt);

public sealed record LibraryTemplateResponse(
    Guid Id,
    string Name,
    string Description,
    string Subject,
    string PreviewText,
    JsonElement BodyDoc,
    string BodyText,
    bool IsPublished,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

/// <summary>What the Site admin's upload answers: the picture's id, with which the document refers to it.</summary>
public sealed record LibraryImageResponse(Guid Id, string ContentType, int Size);

/// <summary>A published design on a member's gallery card.</summary>
public sealed record LibraryDesignResponse(Guid Id, string Name, string Description, string Subject, string PreviewText, DateTimeOffset UpdatedAt);

public sealed class CopyLibraryDesignRequest
{
    /// <summary>The product or client the new email template is for: the design's pictures are copied into it.</summary>
    public Guid? WorkspaceId { get; init; }
}

/// <summary>The design as the start of a new template. Nothing is saved: the editor saves it as it saves any template.</summary>
public sealed record LibraryCopyResponse(string Name, string Subject, string PreviewText, JsonElement BodyDoc);
