namespace Platform.Email.Models;

/// <summary>A design of the platform's library as a list shows it: no document.</summary>
public sealed class EmailLibraryListRow
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public bool IsPublished { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>A whole design. The document is JSON text, as the database holds it.</summary>
public sealed class EmailLibraryRow
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public string BodyDoc { get; set; } = "{}";
    public string BodyText { get; set; } = string.Empty;
    public bool IsPublished { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>A design as a member sees it before choosing it: published ones only.</summary>
public sealed class EmailLibraryMemberRow
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>A published design with its document, for a preview or a copy.</summary>
public sealed class EmailLibraryDesign
{
    public Guid Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public string BodyDoc { get; set; } = "{}";
}

/// <summary>A picture of the library with its bytes. Nothing prints the bytes.</summary>
public sealed class EmailLibraryImage
{
    public Guid Id { get; set; }
    public string ContentType { get; set; } = string.Empty;
    public byte[] Data { get; set; } = [];
}

/// <summary>What the checks on a design leave to store.</summary>
public sealed record EmailLibraryValues(string Name, string Description, string Subject, string PreviewText, string BodyDoc, string BodyText);

public enum EmailLibraryWriteResult
{
    Saved,
    NameTaken,
    Changed,
    NotFound
}
