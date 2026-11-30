namespace Platform.Email.Models;

/// <summary>
/// How the connection to the mail server is encrypted. Stored as the lower-cased name (<c>starttls</c>, <c>ssltls</c>), which is also
/// how the API spells it. There is deliberately no unencrypted choice.
/// </summary>
public enum SmtpSecurity
{
    StartTls,
    SslTls
}

/// <summary>One email hosting configuration as it is read. The password is not here: nothing that reads this needs it.</summary>
public sealed class EmailHostingRow
{
    public Guid Id { get; set; }
    public Guid WorkspaceId { get; set; }
    public string Name { get; set; } = string.Empty;
    public string SmtpHost { get; set; } = string.Empty;
    public int SmtpPort { get; set; }
    public SmtpSecurity Security { get; set; }
    public string Username { get; set; } = string.Empty;
    public string FromName { get; set; } = string.Empty;
    public string FromEmail { get; set; } = string.Empty;
    public string? ReplyTo { get; set; }
    public bool IsDefault { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

/// <summary>The checked and normalized values of a configuration that is about to be written.</summary>
public sealed record EmailHostingValues(
    string Name,
    string Host,
    int Port,
    SmtpSecurity Security,
    string Username,
    string FromName,
    string FromEmail,
    string? ReplyTo,
    bool MakeDefault);

public enum EmailHostingWriteResult
{
    Saved,
    WorkspaceNotFound,
    NotFound,
    NameTaken,

    /// <summary>The server, port or user name changed and no password was sent with them.</summary>
    PasswordRequired
}
