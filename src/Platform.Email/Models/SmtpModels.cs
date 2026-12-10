namespace Platform.Email.Models;

/// <summary>How to reach and sign in to a mail server. A class, not a record, so nothing prints the password by accident.</summary>
public sealed class SmtpServer(string host, int port, SmtpSecurity security, string username, string password)
{
    public string Host { get; } = host;
    public int Port { get; } = port;
    public SmtpSecurity Security { get; } = security;
    public string Username { get; } = username;
    public string Password { get; } = password;
}

/// <summary>One message to one address. <paramref name="Body"/> is the plain text.</summary>
public sealed record SmtpMessage(string FromName, string FromEmail, string? ReplyTo, string To, string Subject, string Body)
{
    public string ToName { get; init; } = string.Empty;

    /// <summary>The same message as HTML. Null: plain text only.</summary>
    public string? HtmlBody { get; init; }

    /// <summary>Where the recipient unsubscribes. Written into the headers, so mail clients can offer it.</summary>
    public string? UnsubscribeUrl { get; init; }

    /// <summary>The pictures the HTML shows with <c>cid:</c> addresses. They are sent inside the message, so no address of ours is needed.</summary>
    public IReadOnlyList<SmtpInlineImage> InlineImages { get; init; } = [];
}

/// <summary>Why a message was not handed over.</summary>
public enum SmtpFailure
{
    None,
    HostNotFound,

    /// <summary>The name leads to this machine or a private network, which the API does not connect to.</summary>
    HostNotAllowed,
    ConnectionFailed,
    Timeout,

    /// <summary>The encrypted connection could not be set up, for example because of the certificate or the wrong kind of encryption.</summary>
    TlsFailed,

    /// <summary>STARTTLS was asked for and the server does not offer it. Nothing is sent without encryption.</summary>
    TlsNotOffered,
    AuthenticationFailed,
    SenderRejected,
    RecipientRejected,
    Rejected
}

/// <param name="ServerReply">What the mail server said, shortened and with the password removed.</param>
public sealed record SmtpOutcome(SmtpFailure Failure, string? ServerReply = null)
{
    public bool Succeeded => Failure == SmtpFailure.None;
}
