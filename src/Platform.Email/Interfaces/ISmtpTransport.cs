using Platform.Email.Models;

namespace Platform.Email.Interfaces;

/// <summary>Hands one message to a mail server. A server that refuses, or cannot be reached, is a result and not an exception.</summary>
public interface ISmtpTransport
{
    Task<SmtpOutcome> SendAsync(SmtpServer server, SmtpMessage message, CancellationToken cancellationToken);
}

/// <summary>Keeps one organization from sending test emails in a loop.</summary>
public interface ITestEmailThrottle
{
    /// <summary>Counts one test for the organization. False when it has had its share for now.</summary>
    bool TryTake(Guid agencyId);
}
