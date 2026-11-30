using System.Security.Cryptography;
using Microsoft.Extensions.Logging;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Utilities;
using Platform.Helpers.Validation;
using Platform.Infrastructure.Data;

namespace Platform.Email.Services;

/// <summary>
/// The rules of email hosting. Adding, changing and testing need the Email platform to be enabled for the organization; reading and
/// deleting do not, so an organization that lost it can still remove what it stored. Only ids and outcomes are logged, never an
/// address, a server or what a server said.
/// </summary>
public sealed class EmailHostingService(
    IEmailHostingRepository repository,
    ISmtpPasswordProtector protector,
    ISmtpTransport transport,
    ITestEmailThrottle throttle,
    ITenantContext tenant,
    ILogger<EmailHostingService> logger) : IEmailHostingService
{
    private const string PasswordNeededAgain = "Enter the password again: the server, port or user name changed.";
    private const string TestSubject = "Test email from JustMakeIt";

    public async Task<EmailHostingListResponse> ListAsync(Guid? workspaceId, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();
        if (workspaceId is null || workspaceId == Guid.Empty)
        {
            new ValidationErrors().Add("workspaceId", "Choose a product or client.").ThrowIfAny();
        }

        await RequireWorkspaceAsync(agencyId, userId, workspaceId!.Value, cancellationToken);
        var rows = await repository.ListAsync(agencyId, userId, workspaceId.Value, cancellationToken);
        var enabled = await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken);

        return new EmailHostingListResponse(rows.Select(ToResponse).ToList(), enabled, protector.IsConfigured);
    }

    public async Task<EmailHostingResponse> CreateAsync(SaveEmailHostingRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();

        var errors = new ValidationErrors();
        if (request.WorkspaceId is null || request.WorkspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        var values = EmailHostingRules.Check(request, errors);
        if (string.IsNullOrEmpty(request.Password))
        {
            errors.Add("password", "Enter the password for the mail server.");
        }

        errors.ThrowIfAny();

        var workspaceId = request.WorkspaceId!.Value;
        await RequireWorkspaceAsync(agencyId, userId, workspaceId, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        RequirePasswordStorage();

        var id = Guid.NewGuid();
        var password = protector.Protect(request.Password!, agencyId, id);
        Check(await repository.InsertAsync(agencyId, userId, workspaceId, id, values!, password, cancellationToken));

        logger.LogInformation("User {UserId} added email hosting {ConfigId} to workspace {WorkspaceId}", userId, id, workspaceId);
        return ToResponse(await RequireConfigAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<EmailHostingResponse> UpdateAsync(Guid id, SaveEmailHostingRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();
        var existing = await RequireConfigAsync(agencyId, userId, id, cancellationToken);

        var errors = new ValidationErrors();
        var values = EmailHostingRules.Check(request, errors);
        errors.ThrowIfAny();

        // A stored password belongs to the server and account it was typed for. Pointing it somewhere else needs it typed again.
        var keepsPassword = string.IsNullOrEmpty(request.Password);
        if (keepsPassword && (values!.Host != existing.SmtpHost || values.Port != existing.SmtpPort || values.Username != existing.Username))
        {
            new ValidationErrors().Add("password", PasswordNeededAgain).ThrowIfAny();
        }

        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);

        byte[]? password = null;
        if (!keepsPassword)
        {
            RequirePasswordStorage();
            password = protector.Protect(request.Password!, agencyId, id);
        }

        Check(await repository.UpdateAsync(agencyId, userId, existing.WorkspaceId, id, values!, password, cancellationToken));

        logger.LogInformation("User {UserId} changed email hosting {ConfigId}", userId, id);
        return ToResponse(await RequireConfigAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task DeleteAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();

        if (!await repository.DeleteAsync(agencyId, userId, id, cancellationToken))
        {
            throw NotFound();
        }

        logger.LogInformation("User {UserId} deleted email hosting {ConfigId}", userId, id);
    }

    public async Task<TestEmailResponse> SendTestAsync(Guid id, SendTestEmailRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = Require();
        var config = await RequireConfigAsync(agencyId, userId, id, cancellationToken);

        if (!EmailAddressHelper.TryNormalize(request.To, out var to))
        {
            new ValidationErrors().Add("to", "Enter a valid email address to send the test to.").ThrowIfAny();
        }

        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        var password = await RequireReadablePasswordAsync(agencyId, userId, id, cancellationToken);

        // Counted last, so a request that never reaches a mail server does not use up an attempt.
        if (!throttle.TryTake(agencyId))
        {
            throw new AppException(429, "Too many test emails. Wait a minute, then try again.", "too_many_test_emails");
        }

        var outcome = await transport.SendAsync(
            new SmtpServer(config.SmtpHost, config.SmtpPort, config.Security, config.Username, password),
            new SmtpMessage(config.FromName, config.FromEmail, config.ReplyTo, to!, TestSubject, TestBody(config.Name)),
            cancellationToken);

        logger.LogInformation("User {UserId} tested email hosting {ConfigId}: {Outcome}", userId, id, outcome.Failure);
        return new TestEmailResponse(outcome.Succeeded, FailureCode(outcome.Failure), outcome.ServerReply);
    }

    private static string TestBody(string configName) =>
        $"This is a test email from JustMakeIt.\n\nIt was sent with the email hosting configuration \"{configName}\". " +
        "If you can read it, these settings can send mail.\n";

    private static string? FailureCode(SmtpFailure failure) => failure switch
    {
        SmtpFailure.None => null,
        SmtpFailure.HostNotFound => "host_not_found",
        SmtpFailure.HostNotAllowed => "host_not_allowed",
        SmtpFailure.ConnectionFailed => "connection_failed",
        SmtpFailure.Timeout => "timeout",
        SmtpFailure.TlsFailed => "tls_failed",
        SmtpFailure.TlsNotOffered => "tls_not_offered",
        SmtpFailure.AuthenticationFailed => "authentication_failed",
        SmtpFailure.SenderRejected => "sender_rejected",
        SmtpFailure.RecipientRejected => "recipient_rejected",
        _ => "rejected"
    };

    private async Task<string> RequireReadablePasswordAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken)
    {
        if (!protector.IsConfigured)
        {
            logger.LogError("Email:EncryptionKey is not configured, so stored SMTP passwords cannot be read");
            throw new ConflictException("The server is not set up to read saved passwords.", "encryption_not_configured");
        }

        var stored = await repository.FindPasswordAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();
        try
        {
            return protector.Unprotect(stored, agencyId, id);
        }
        catch (CryptographicException)
        {
            logger.LogError("The stored password of email hosting {ConfigId} cannot be read: was Email:EncryptionKey changed?", id);
            throw new ConflictException("The saved password cannot be read. Edit the configuration and enter it again.", "password_unreadable");
        }
    }

    // The endpoint's policy has already looked at the access token; this is the same rule again, so no other caller can skip it.
    private (Guid AgencyId, Guid UserId) Require()
    {
        var agencyId = tenant.RequireAgencyId();
        var userId = tenant.RequireUserId();

        if (!tenant.HasPermission(PermissionKeys.EmailHostingManage))
        {
            throw new ForbiddenException("Your role is not allowed to manage email hosting.", "insufficient_permission");
        }

        return (agencyId, userId);
    }

    private async Task RequireWorkspaceAsync(Guid agencyId, Guid userId, Guid workspaceId, CancellationToken cancellationToken)
    {
        if (!await repository.WorkspaceExistsAsync(agencyId, userId, workspaceId, cancellationToken))
        {
            throw WorkspaceNotFound();
        }
    }

    private async Task<EmailHostingRow> RequireConfigAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken) =>
        await repository.FindAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();

    private async Task RequireEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        if (!await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Email is not enabled for your organization. Ask the platform administrator.", "platform_not_enabled");
        }
    }

    // Never store a password in the clear because the key is missing: refuse instead.
    private void RequirePasswordStorage()
    {
        if (!protector.IsConfigured)
        {
            logger.LogError("Email:EncryptionKey is not configured, so SMTP passwords cannot be stored");
            throw new ConflictException("Passwords cannot be saved yet: the server is not set up for it.", "encryption_not_configured");
        }
    }

    private static void Check(EmailHostingWriteResult result)
    {
        switch (result)
        {
            case EmailHostingWriteResult.Saved:
                return;
            case EmailHostingWriteResult.WorkspaceNotFound:
                throw WorkspaceNotFound();
            case EmailHostingWriteResult.NameTaken:
                throw new ConflictException("There is already a configuration with that name.", "email_host_exists");
            case EmailHostingWriteResult.PasswordRequired:
                new ValidationErrors().Add("password", PasswordNeededAgain).ThrowIfAny();
                return;
            default:
                throw NotFound();
        }
    }

    private static NotFoundException NotFound() => new("That email hosting configuration was not found.", "email_host_not_found");

    private static NotFoundException WorkspaceNotFound() => new("That product or client was not found.", "workspace_not_found");

    private static EmailHostingResponse ToResponse(EmailHostingRow row) => new(
        row.Id,
        row.WorkspaceId,
        row.Name,
        row.SmtpHost,
        row.SmtpPort,
        row.Security.ToDb(),
        row.Username,
        row.FromName,
        row.FromEmail,
        row.ReplyTo,
        row.IsDefault,
        row.CreatedAt,
        row.UpdatedAt);
}
