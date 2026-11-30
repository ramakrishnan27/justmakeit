namespace Platform.Email.Models;

/// <summary>Why a campaign stopped without being sent to everybody. The web client has words for each (a test compares them).</summary>
public static class SendProblems
{
    public const string MissedTime = "missed_time";
    public const string WorkspaceDeleted = "workspace_deleted";
    public const string PlatformNotEnabled = "platform_not_enabled";
    public const string NoEmailHosting = "no_email_hosting";
    public const string SendingNotConfigured = "sending_not_configured";
    public const string PasswordUnreadable = "password_unreadable";
    public const string NoRecipients = "no_recipients";
    public const string AllFailed = "all_failed";

    // The rest are what the mail server, or the way to it, said.
    public const string HostNotFound = "host_not_found";
    public const string HostNotAllowed = "host_not_allowed";
    public const string ConnectionFailed = "connection_failed";
    public const string Timeout = "timeout";
    public const string TlsFailed = "tls_failed";
    public const string TlsNotOffered = "tls_not_offered";
    public const string AuthenticationFailed = "authentication_failed";
    public const string SenderRejected = "sender_rejected";

    public static string Of(SmtpFailure failure) => failure switch
    {
        SmtpFailure.HostNotFound => HostNotFound,
        SmtpFailure.HostNotAllowed => HostNotAllowed,
        SmtpFailure.ConnectionFailed => ConnectionFailed,
        SmtpFailure.Timeout => Timeout,
        SmtpFailure.TlsFailed => TlsFailed,
        SmtpFailure.TlsNotOffered => TlsNotOffered,
        SmtpFailure.AuthenticationFailed => AuthenticationFailed,
        SmtpFailure.SenderRejected => SenderRejected,
        _ => AllFailed
    };
}

/// <summary>A campaign that is being sent, as the database function names it.</summary>
public sealed class ClaimedCampaign
{
    public Guid AgencyId { get; set; }
    public Guid CampaignId { get; set; }
    public bool EmailEnabled { get; set; }
}

/// <summary>What the sender needs of one campaign.</summary>
public sealed class SendJob
{
    public Guid CampaignId { get; set; }
    public Guid WorkspaceId { get; set; }
    public bool WorkspaceDeleted { get; set; }
    public string Subject { get; set; } = string.Empty;
    public string PreviewText { get; set; } = string.Empty;
    public string BodyDoc { get; set; } = "{}";
    public string BodyText { get; set; } = string.Empty;
    public bool Prepared { get; set; }
}

/// <summary>The default mail server of a product or client. A class, so nothing prints the password bytes by accident.</summary>
public sealed class SendingServer
{
    public Guid Id { get; set; }
    public string SmtpHost { get; set; } = string.Empty;
    public int SmtpPort { get; set; }
    public string Security { get; set; } = string.Empty;
    public string Username { get; set; } = string.Empty;
    public byte[] PasswordEncrypted { get; set; } = [];
    public string FromName { get; set; } = string.Empty;
    public string FromEmail { get; set; } = string.Empty;
    public string? ReplyTo { get; set; }
}

/// <summary>One recipient that is being sent to now.</summary>
public sealed class Delivery
{
    public Guid Id { get; set; }
    public string Email { get; set; } = string.Empty;
    public string FullName { get; set; } = string.Empty;

    /// <summary>How many times it has been tried before this one.</summary>
    public int Attempts { get; set; }
}
