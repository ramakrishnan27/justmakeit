namespace Platform.Email.Models;

/// <summary>A stored picture with its bytes. A class with settable properties, as Dapper needs; nothing prints the bytes.</summary>
public sealed class EmailImageData
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string ContentType { get; set; } = string.Empty;
    public byte[] Data { get; set; } = [];
}

/// <summary>What the upload answers: the picture's id, with which the document refers to it.</summary>
public sealed record EmailImageResponse(Guid Id, Guid WorkspaceId, string ContentType, int Size);

/// <summary>A picture that travels inside an email, named by the id the message's HTML points at (<c>cid:</c>).</summary>
public sealed record SmtpInlineImage(string ContentId, string ContentType, byte[] Data);
