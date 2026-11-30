namespace Platform.Email.Models;

/// <summary>One email template as it is read for editing or previewing. <see cref="BodyDoc"/> is the editor's document as JSON text.</summary>
public sealed class EmailTemplateRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public string BodyDoc { get; set; } = "{}";
    public string BodyText { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>One row of the list: enough for a card, without the document.</summary>
public sealed class EmailTemplateListRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public string Excerpt { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed record EmailTemplatePage(IReadOnlyList<EmailTemplateListRow> Items, int TotalCount);

/// <summary>The checked and normalized values of a template that is about to be written. The text is derived from the document.</summary>
public sealed record EmailTemplateValues(string Name, string Subject, string PreviewText, string BodyDoc, string BodyText);

public enum EmailTemplateWriteResult
{
    Saved,
    WorkspaceNotFound,
    NameTaken,

    /// <summary>Someone saved the template after the caller read it.</summary>
    Changed,
    NotFound
}
