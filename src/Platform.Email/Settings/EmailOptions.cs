using System.Text;
using Microsoft.Extensions.Options;

namespace Platform.Email.Settings;

/// <summary>The <c>Email</c> section of the configuration.</summary>
public sealed class EmailOptions
{
    public const string SectionName = "Email";

    public const int MinimumKeyBytes = 32;

    /// <summary>
    /// The secret that stored SMTP passwords are encrypted with: random text of at least 32 bytes, set in user-secrets or the
    /// environment (<c>Email__EncryptionKey</c>), never committed. Empty means passwords cannot be saved. Changing or losing it
    /// makes every stored password unreadable, so each would have to be entered again.
    /// </summary>
    public string EncryptionKey { get; set; } = string.Empty;

    /// <summary>
    /// Whether a mail server on this machine or a private network may be connected to. Off by default: whoever manages email hosting
    /// chooses the server's address, and must not be able to point the API at the network it runs in. Turn it on only to try sending
    /// against a local test server.
    /// </summary>
    public bool AllowPrivateHosts { get; set; }

    /// <summary>The longest one send may take, from looking up the server to its answer.</summary>
    public int SendTimeoutSeconds { get; set; } = 20;

    /// <summary>The most test emails one organization may send in a minute.</summary>
    public int TestsPerMinute { get; set; } = 5;

    /// <summary>
    /// The address recipients reach this API at, for the unsubscribe link of every campaign email: for example
    /// <c>https://mail.example.com</c>. Empty means campaigns cannot be scheduled or sent. A localhost address is for trying
    /// things out: its links work only on this machine.
    /// </summary>
    public string PublicBaseUrl { get; set; } = string.Empty;

    /// <summary>The <c>Email:Campaigns</c> section: the sender of scheduled campaigns.</summary>
    public CampaignSendingOptions Campaigns { get; set; } = new();
}

public sealed class CampaignSendingOptions
{
    /// <summary>Whether this copy of the API sends scheduled campaigns.</summary>
    public bool WorkerEnabled { get; set; } = true;

    /// <summary>How often it looks for what is due.</summary>
    public int PollSeconds { get; set; } = 15;

    /// <summary>The most emails of one campaign in a minute. Mail providers limit how fast and how many may be sent.</summary>
    public int MessagesPerMinute { get; set; } = 30;

    /// <summary>How often one recipient, or an unreachable server, is tried before giving up.</summary>
    public int MaxAttempts { get; set; } = 3;

    /// <summary>A campaign found more than this overdue (the API was not running) is not sent: it is marked failed.</summary>
    public int MaxLateMinutes { get; set; } = 60;

    public int StartupDelaySeconds { get; set; } = 5;
}

public sealed class EmailOptionsValidator : IValidateOptions<EmailOptions>
{
    public ValidateOptionsResult Validate(string? name, EmailOptions options)
    {
        var key = options.EncryptionKey ?? string.Empty;

        var failures = new List<string>();

        // The message names the setting and never the value.
        if (key.Length > 0 && Encoding.UTF8.GetByteCount(key) < EmailOptions.MinimumKeyBytes)
        {
            failures.Add($"Email:EncryptionKey must be at least {EmailOptions.MinimumKeyBytes} bytes, or empty.");
        }

        if (options.SendTimeoutSeconds is < 5 or > 120)
        {
            failures.Add("Email:SendTimeoutSeconds must be between 5 and 120.");
        }

        if (options.TestsPerMinute is < 1 or > 100)
        {
            failures.Add("Email:TestsPerMinute must be between 1 and 100.");
        }

        if (!string.IsNullOrEmpty(options.PublicBaseUrl) && !IsBaseAddress(options.PublicBaseUrl))
        {
            failures.Add("Email:PublicBaseUrl must be an http or https address with no query, or empty.");
        }

        var campaigns = options.Campaigns;
        if (campaigns.PollSeconds is < 1 or > 300)
        {
            failures.Add("Email:Campaigns:PollSeconds must be between 1 and 300.");
        }

        if (campaigns.MessagesPerMinute is < 1 or > 600)
        {
            failures.Add("Email:Campaigns:MessagesPerMinute must be between 1 and 600.");
        }

        if (campaigns.MaxAttempts is < 1 or > 10)
        {
            failures.Add("Email:Campaigns:MaxAttempts must be between 1 and 10.");
        }

        if (campaigns.MaxLateMinutes is < 5 or > 10080)
        {
            failures.Add("Email:Campaigns:MaxLateMinutes must be between 5 and 10080.");
        }

        if (campaigns.StartupDelaySeconds is < 0 or > 300)
        {
            failures.Add("Email:Campaigns:StartupDelaySeconds must be between 0 and 300.");
        }

        return failures.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(failures);
    }

    private static bool IsBaseAddress(string value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var address)
        && (address.Scheme == Uri.UriSchemeHttp || address.Scheme == Uri.UriSchemeHttps)
        && address.Query.Length == 0 && address.Fragment.Length == 0 && address.UserInfo.Length == 0;
}
