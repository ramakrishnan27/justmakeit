namespace Platform.Email.DTOs;

/// <summary>
/// A configuration to add or to change. A class, not a record, so nothing prints the password by accident.
/// </summary>
public sealed class SaveEmailHostingRequest
{
    /// <summary>Which product or client it belongs to. Needed to add one; ignored on a change, since a configuration does not move.</summary>
    public Guid? WorkspaceId { get; init; }

    public string? Name { get; init; }
    public string? Host { get; init; }
    public int? Port { get; init; }

    /// <summary><c>starttls</c> or <c>ssltls</c>.</summary>
    public string? Security { get; init; }

    public string? Username { get; init; }

    /// <summary>Needed to add one. On a change, empty keeps the stored password, unless the server, port or user name changed.</summary>
    public string? Password { get; init; }

    public string? FromName { get; init; }
    public string? FromEmail { get; init; }
    public string? ReplyTo { get; init; }

    /// <summary>Make this the one campaigns use. Sending false never takes the default away: another one is made the default instead.</summary>
    public bool IsDefault { get; init; }
}

/// <summary>A configuration. It never carries the password, in any form.</summary>
public sealed record EmailHostingResponse(
    Guid Id,
    Guid WorkspaceId,
    string Name,
    string Host,
    int Port,
    string Security,
    string Username,
    string FromName,
    string FromEmail,
    string? ReplyTo,
    bool IsDefault,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

/// <summary>The configurations of one product or client, and whether more can be saved right now.</summary>
/// <param name="EmailEnabled">The Site admin enabled the Email platform for the organization.</param>
/// <param name="PasswordStorageReady">The server has the key it needs to store passwords.</param>
public sealed record EmailHostingListResponse(
    IReadOnlyList<EmailHostingResponse> Items,
    bool EmailEnabled,
    bool PasswordStorageReady);

/// <summary>Where to send a test email with a saved configuration.</summary>
public sealed class SendTestEmailRequest
{
    public string? To { get; init; }
}

/// <summary>
/// What came of a test. A mail server that refuses is a result of the test, not an error of the request, so this answers 200 either
/// way.
/// </summary>
/// <param name="Sent">The mail server accepted the message. It says nothing about the inbox it ends up in.</param>
/// <param name="Failure">Why not, as a code such as <c>authentication_failed</c>; null when it was sent.</param>
/// <param name="ServerReply">What the mail server said, shortened; null when it said nothing.</param>
public sealed record TestEmailResponse(bool Sent, string? Failure, string? ServerReply);
