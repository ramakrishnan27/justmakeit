using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using NSubstitute;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Services;
using Platform.Email.Settings;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;

namespace Platform.Email.Tests;

public sealed class EmailHostingServiceTests
{
    private static readonly Guid AgencyId = Guid.Parse("11111111-1111-1111-1111-111111111111");
    private static readonly Guid UserId = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private static readonly Guid WorkspaceId = Guid.Parse("33333333-3333-3333-3333-333333333333");
    private static readonly Guid ConfigId = Guid.Parse("44444444-4444-4444-4444-444444444444");

    private const string Password = "s3cret-Mail-Pass";

    private readonly IEmailHostingRepository _repository = Substitute.For<IEmailHostingRepository>();
    private readonly TenantContext _tenant = new();
    private readonly CapturingLogger _logger = new();
    private readonly ISmtpTransport _transport = Substitute.For<ISmtpTransport>();
    private readonly ITestEmailThrottle _throttle = Substitute.For<ITestEmailThrottle>();
    private readonly SmtpPasswordProtector _protector = new(Options.Create(new EmailOptions { EncryptionKey = new string('k', 40) }));

    private byte[]? _storedPassword;
    private Guid _storedId;
    private EmailHostingValues? _written;

    public EmailHostingServiceTests()
    {
        _tenant.Set(AgencyId, UserId, "organizationadmin", [PermissionKeys.EmailHostingManage]);
        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(true);
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(true);
        _repository.ListAsync(default, default, default, default).ReturnsForAnyArgs([]);

        _repository.InsertAsync(default, default, default, default, default!, default!, default).ReturnsForAnyArgs(call =>
        {
            _storedId = call.ArgAt<Guid>(3);
            _written = call.ArgAt<EmailHostingValues>(4);
            _storedPassword = call.ArgAt<byte[]>(5);
            return EmailHostingWriteResult.Saved;
        });
        _repository.UpdateAsync(default, default, default, default, default!, default, default).ReturnsForAnyArgs(call =>
        {
            _storedId = call.ArgAt<Guid>(3);
            _written = call.ArgAt<EmailHostingValues>(4);
            _storedPassword = call.ArgAt<byte[]?>(5);
            return EmailHostingWriteResult.Saved;
        });
        _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs(call => Row(call.ArgAt<Guid>(2)));
        _repository.FindPasswordAsync(default, default, default, default)
            .ReturnsForAnyArgs(call => _protector.Protect(Password, AgencyId, call.ArgAt<Guid>(2)));
        _throttle.TryTake(default).ReturnsForAnyArgs(true);
        _transport.SendAsync(default!, default!, default).ReturnsForAnyArgs(new SmtpOutcome(SmtpFailure.None));
    }

    private static EmailHostingRow Row(Guid id) => new()
    {
        Id = id,
        WorkspaceId = WorkspaceId,
        Name = "Main",
        SmtpHost = "smtp.example.com",
        SmtpPort = 587,
        Security = SmtpSecurity.StartTls,
        Username = "mailer@example.com",
        FromName = "Northwind",
        FromEmail = "news@example.com",
        IsDefault = true
    };

    private EmailHostingService Service(ISmtpPasswordProtector? protector = null) =>
        new(_repository, protector ?? _protector, _transport, _throttle, _tenant, _logger);

    private static SaveEmailHostingRequest Request(
        string? name = "Main", string? host = "smtp.example.com", int? port = 587, string? security = "starttls",
        string? username = "mailer@example.com", string? password = Password, string? fromName = "Northwind",
        string? fromEmail = "news@example.com", string? replyTo = null, bool isDefault = false, Guid? workspaceId = null) => new()
    {
        WorkspaceId = workspaceId ?? WorkspaceId,
        Name = name,
        Host = host,
        Port = port,
        Security = security,
        Username = username,
        Password = password,
        FromName = fromName,
        FromEmail = fromEmail,
        ReplyTo = replyTo,
        IsDefault = isDefault
    };

    private static async Task<string[]> FieldsRefused(Func<Task> action)
    {
        var exception = await Assert.ThrowsAsync<BadRequestException>(action);
        Assert.Equal("validation_failed", exception.Code);
        return [.. exception.Errors!.Keys.Order()];
    }

    // --- Who ------------------------------------------------------------------------------------------

    [Fact]
    public async Task WithoutThePermission_EveryMethodIsRefused_AndTheDatabaseIsNeverAsked()
    {
        _tenant.Set(AgencyId, UserId, "marketingmanager", PermissionKeys.All.Where(key => key != PermissionKeys.EmailHostingManage));
        var service = Service();

        Func<Task>[] actions =
        [
            () => service.ListAsync(WorkspaceId, default),
            () => service.CreateAsync(Request(), default),
            () => service.UpdateAsync(ConfigId, Request(), default),
            () => service.DeleteAsync(ConfigId, default),
            () => service.SendTestAsync(ConfigId, new SendTestEmailRequest { To = "someone@example.org" }, default)
        ];
        foreach (var action in actions)
        {
            var exception = await Assert.ThrowsAsync<ForbiddenException>(action);
            Assert.Equal("insufficient_permission", exception.Code);
        }

        Assert.Empty(_repository.ReceivedCalls());
    }

    // --- Reading --------------------------------------------------------------------------------------

    [Fact]
    public async Task List_SaysWhetherEmailIsEnabledAndPasswordsCanBeStored()
    {
        _repository.ListAsync(default, default, default, default).ReturnsForAnyArgs([Row(ConfigId)]);
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);
        var unconfigured = new SmtpPasswordProtector(Options.Create(new EmailOptions()));

        var answer = await Service(unconfigured).ListAsync(WorkspaceId, default);

        Assert.False(answer.EmailEnabled);
        Assert.False(answer.PasswordStorageReady);
        var item = Assert.Single(answer.Items);
        Assert.Equal(("smtp.example.com", 587, "starttls", true), (item.Host, item.Port, item.Security, item.IsDefault));
    }

    [Fact]
    public async Task AnAnswer_HasNoPlaceForAPassword()
    {
        var properties = typeof(EmailHostingResponse).GetProperties().Select(property => property.Name);

        Assert.DoesNotContain(properties, name => name.Contains("Password", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(typeof(EmailHostingRow).GetProperties(), property => property.Name.Contains("Password", StringComparison.OrdinalIgnoreCase));
        await Task.CompletedTask;
    }

    [Fact]
    public async Task List_NeedsAWorkspace_ThatExists()
    {
        Assert.Equal(["workspaceId"], await FieldsRefused(() => Service().ListAsync(null, default)));
        Assert.Equal(["workspaceId"], await FieldsRefused(() => Service().ListAsync(Guid.Empty, default)));

        _repository.WorkspaceExistsAsync(default, default, default, default).ReturnsForAnyArgs(false);
        var exception = await Assert.ThrowsAsync<NotFoundException>(() => Service().ListAsync(WorkspaceId, default));
        Assert.Equal("workspace_not_found", exception.Code);
    }

    // --- Adding ---------------------------------------------------------------------------------------

    [Fact]
    public async Task Create_StoresThePasswordEncrypted_BoundToThatOrganizationAndConfiguration()
    {
        await Service().CreateAsync(Request(isDefault: true), default);

        Assert.NotNull(_storedPassword);
        Assert.DoesNotContain(Password, System.Text.Encoding.UTF8.GetString(_storedPassword));
        Assert.Equal(Password, _protector.Unprotect(_storedPassword, AgencyId, _storedId));
        Assert.True(_written!.MakeDefault);
    }

    [Fact]
    public async Task Create_NormalizesWhatItWrites()
    {
        await Service().CreateAsync(
            Request(name: "  Main  ", host: " SMTP.Example.COM ", username: " mailer@example.com ", fromName: " Northwind ",
                fromEmail: " News@Example.com ", replyTo: "  "),
            default);

        Assert.Equal(
            new EmailHostingValues("Main", "smtp.example.com", 587, SmtpSecurity.StartTls, "mailer@example.com", "Northwind", "news@example.com", null, false),
            _written);
    }

    [Fact]
    public async Task Create_WithNothing_NamesEveryFieldThatIsMissing()
    {
        var fields = await FieldsRefused(() => Service().CreateAsync(new SaveEmailHostingRequest(), default));

        Assert.Equal(["fromEmail", "fromName", "host", "name", "password", "port", "security", "username", "workspaceId"], fields);
        Assert.Empty(_repository.ReceivedCalls());
    }

    [Theory]
    [InlineData("host", "http://smtp.example.com")]
    [InlineData("host", "smtp.example.com:587")]
    [InlineData("host", "smtp.exa mple.com")]
    [InlineData("host", "user@example.com")]
    [InlineData("security", "none")]
    [InlineData("security", "StartTls")]
    [InlineData("security", "1")]
    [InlineData("name", "Main\r\nBcc: x@example.com")]
    [InlineData("fromName", "North\nwind")]
    [InlineData("username", "mail\ter")]
    [InlineData("password", "abc\r\nRCPT TO")]
    [InlineData("fromEmail", "not-an-address")]
    [InlineData("fromEmail", "Northwind <news@example.com>")]
    [InlineData("replyTo", "nope")]
    public async Task Create_RefusesAValueThatDoesNotBelong(string field, string value)
    {
        var request = field switch
        {
            "host" => Request(host: value),
            "security" => Request(security: value),
            "name" => Request(name: value),
            "fromName" => Request(fromName: value),
            "username" => Request(username: value),
            "password" => Request(password: value),
            "fromEmail" => Request(fromEmail: value),
            _ => Request(replyTo: value)
        };

        Assert.Equal([field], await FieldsRefused(() => Service().CreateAsync(request, default)));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    [InlineData(65536)]
    public async Task Create_RefusesAPortOutOfRange(int port) =>
        Assert.Equal(["port"], await FieldsRefused(() => Service().CreateAsync(Request(port: port), default)));

    [Theory]
    [InlineData("smtp.example.com")]
    [InlineData("localhost")]
    [InlineData("192.168.1.20")]
    [InlineData("::1")]
    public async Task Create_AcceptsAServerNameOrAddress(string host)
    {
        await Service().CreateAsync(Request(host: host), default);

        Assert.Equal(host, _written!.Host);
    }

    [Fact]
    public async Task Create_LimitsTheLengths()
    {
        var fields = await FieldsRefused(() => Service().CreateAsync(
            Request(name: new string('n', 81), username: new string('u', 321), password: new string('p', 257), fromName: new string('f', 101)),
            default));

        Assert.Equal(["fromName", "name", "password", "username"], fields);
    }

    [Fact]
    public async Task Create_WhenTheEmailPlatformIsNotEnabled_IsRefused()
    {
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        var exception = await Assert.ThrowsAsync<ConflictException>(() => Service().CreateAsync(Request(), default));

        Assert.Equal("platform_not_enabled", exception.Code);
        Assert.Null(_written);
    }

    [Fact]
    public async Task Create_WithoutAnEncryptionKey_StoresNothing()
    {
        var unconfigured = new SmtpPasswordProtector(Options.Create(new EmailOptions()));

        var exception = await Assert.ThrowsAsync<ConflictException>(() => Service(unconfigured).CreateAsync(Request(), default));

        Assert.Equal("encryption_not_configured", exception.Code);
        Assert.Null(_written);
    }

    [Theory]
    [InlineData(EmailHostingWriteResult.NameTaken, "email_host_exists", typeof(ConflictException))]
    [InlineData(EmailHostingWriteResult.WorkspaceNotFound, "workspace_not_found", typeof(NotFoundException))]
    public async Task Create_SaysWhatTheDatabaseRefused(EmailHostingWriteResult result, string code, Type type)
    {
        _repository.InsertAsync(default, default, default, default, default!, default!, default).ReturnsForAnyArgs(result);

        var exception = await Assert.ThrowsAnyAsync<AppException>(() => Service().CreateAsync(Request(), default));

        Assert.IsType(type, exception);
        Assert.Equal(code, exception.Code);
    }

    // --- Changing -------------------------------------------------------------------------------------

    [Fact]
    public async Task Update_WithoutAPassword_KeepsTheStoredOne()
    {
        await Service().UpdateAsync(ConfigId, Request(name: "Renamed", password: ""), default);

        Assert.Null(_storedPassword);
        Assert.Equal("Renamed", _written!.Name);
    }

    [Fact]
    public async Task Update_WithAPassword_ReplacesIt()
    {
        await Service().UpdateAsync(ConfigId, Request(password: "another-One"), default);

        Assert.Equal("another-One", _protector.Unprotect(_storedPassword!, AgencyId, ConfigId));
    }

    [Theory]
    [InlineData("smtp.evil.example", 587, "mailer@example.com")]
    [InlineData("smtp.example.com", 2525, "mailer@example.com")]
    [InlineData("smtp.example.com", 587, "someone-else@example.com")]
    public async Task Update_ThatPointsTheStoredPasswordElsewhere_NeedsItTypedAgain(string host, int port, string username)
    {
        var fields = await FieldsRefused(() =>
            Service().UpdateAsync(ConfigId, Request(host: host, port: port, username: username, password: null), default));

        Assert.Equal(["password"], fields);
        Assert.Null(_written);

        await Service().UpdateAsync(ConfigId, Request(host: host, port: port, username: username, password: "typed-again"), default);
        Assert.Equal(host, _written!.Host);
    }

    [Fact]
    public async Task Update_ThatLostARaceForTheServer_AsksForThePasswordToo()
    {
        _repository.UpdateAsync(default, default, default, default, default!, default, default)
            .ReturnsForAnyArgs(EmailHostingWriteResult.PasswordRequired);

        Assert.Equal(["password"], await FieldsRefused(() => Service().UpdateAsync(ConfigId, Request(password: null), default)));
    }

    [Fact]
    public async Task Update_StaysInTheWorkspaceTheConfigurationIsIn_WhateverTheRequestSays()
    {
        await Service().UpdateAsync(ConfigId, Request(workspaceId: Guid.NewGuid()), default);

        await _repository.Received(1).UpdateAsync(
            AgencyId, UserId, WorkspaceId, ConfigId, Arg.Any<EmailHostingValues>(), Arg.Any<byte[]?>(), Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Update_OfSomethingThatIsNotThere_IsNotFound()
    {
        _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs((EmailHostingRow?)null);

        var exception = await Assert.ThrowsAsync<NotFoundException>(() => Service().UpdateAsync(ConfigId, Request(), default));

        Assert.Equal("email_host_not_found", exception.Code);
    }

    [Fact]
    public async Task Update_WhenTheEmailPlatformIsNotEnabled_IsRefused()
    {
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        var exception = await Assert.ThrowsAsync<ConflictException>(() => Service().UpdateAsync(ConfigId, Request(), default));

        Assert.Equal("platform_not_enabled", exception.Code);
        Assert.Null(_written);
    }

    // --- Deleting -------------------------------------------------------------------------------------

    [Fact]
    public async Task Delete_WorksEvenWhenTheEmailPlatformWasTakenAway()
    {
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);
        _repository.DeleteAsync(default, default, default, default).ReturnsForAnyArgs(true);

        await Service().DeleteAsync(ConfigId, default);

        await _repository.Received(1).DeleteAsync(AgencyId, UserId, ConfigId, Arg.Any<CancellationToken>());
    }

    [Fact]
    public async Task Delete_OfSomethingThatIsNotThere_IsNotFound()
    {
        _repository.DeleteAsync(default, default, default, default).ReturnsForAnyArgs(false);

        var exception = await Assert.ThrowsAsync<NotFoundException>(() => Service().DeleteAsync(ConfigId, default));

        Assert.Equal("email_host_not_found", exception.Code);
    }

    // --- Testing a configuration ----------------------------------------------------------------------

    private Task<TestEmailResponse> Send(string? to = "someone@example.org", ISmtpPasswordProtector? protector = null) =>
        Service(protector).SendTestAsync(ConfigId, new SendTestEmailRequest { To = to }, default);

    [Fact]
    public async Task Test_SendsWithTheSavedSettingsAndThePasswordOpened_ToTheAddressGiven()
    {
        SmtpServer? server = null;
        SmtpMessage? message = null;
        _transport.SendAsync(default!, default!, default).ReturnsForAnyArgs(call =>
        {
            server = call.ArgAt<SmtpServer>(0);
            message = call.ArgAt<SmtpMessage>(1);
            return new SmtpOutcome(SmtpFailure.None);
        });

        var answer = await Send("  Someone@Example.ORG ");

        Assert.Equal(new TestEmailResponse(true, null, null), answer);
        Assert.Equal(("smtp.example.com", 587, SmtpSecurity.StartTls), (server!.Host, server.Port, server.Security));
        Assert.Equal(("mailer@example.com", Password), (server.Username, server.Password));
        Assert.Equal(("Northwind", "news@example.com", "someone@example.org"), (message!.FromName, message.FromEmail, message.To));
        Assert.Equal("Test email from JustMakeIt", message.Subject);
        Assert.Contains("\"Main\"", message.Body);
        Assert.DoesNotContain(Password, message.Body);
        _throttle.Received(1).TryTake(AgencyId);
    }

    [Theory]
    [InlineData(SmtpFailure.HostNotFound, "host_not_found")]
    [InlineData(SmtpFailure.HostNotAllowed, "host_not_allowed")]
    [InlineData(SmtpFailure.ConnectionFailed, "connection_failed")]
    [InlineData(SmtpFailure.Timeout, "timeout")]
    [InlineData(SmtpFailure.TlsFailed, "tls_failed")]
    [InlineData(SmtpFailure.TlsNotOffered, "tls_not_offered")]
    [InlineData(SmtpFailure.AuthenticationFailed, "authentication_failed")]
    [InlineData(SmtpFailure.SenderRejected, "sender_rejected")]
    [InlineData(SmtpFailure.RecipientRejected, "recipient_rejected")]
    [InlineData(SmtpFailure.Rejected, "rejected")]
    public async Task Test_ThatFails_IsAnAnswerWithTheReason(SmtpFailure failure, string code)
    {
        _transport.SendAsync(default!, default!, default).ReturnsForAnyArgs(new SmtpOutcome(failure, "535 nope"));

        Assert.Equal(new TestEmailResponse(false, code, "535 nope"), await Send());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not-an-address")]
    [InlineData("a@example.com, b@example.com")]
    [InlineData("a@example.com\r\nBcc: b@example.com")]
    public async Task Test_GoesToExactlyOneValidAddress(string? to)
    {
        Assert.Equal(["to"], await FieldsRefused(() => Send(to)));
        Assert.Empty(_transport.ReceivedCalls());
    }

    [Fact]
    public async Task Test_OfSomethingThatIsNotThere_SendsNothing()
    {
        _repository.FindAsync(default, default, default, default).ReturnsForAnyArgs((EmailHostingRow?)null);

        var exception = await Assert.ThrowsAsync<NotFoundException>(() => Send());

        Assert.Equal("email_host_not_found", exception.Code);
        Assert.Empty(_transport.ReceivedCalls());
    }

    [Fact]
    public async Task Test_NeedsTheEmailPlatform()
    {
        _repository.IsEmailEnabledAsync(default, default, default).ReturnsForAnyArgs(false);

        var exception = await Assert.ThrowsAsync<ConflictException>(() => Send());

        Assert.Equal("platform_not_enabled", exception.Code);
        Assert.Empty(_transport.ReceivedCalls());
    }

    [Fact]
    public async Task Test_WithoutTheKey_OrWithAnotherOne_SaysSo_AndSendsNothing()
    {
        var none = new SmtpPasswordProtector(Options.Create(new EmailOptions()));
        var other = new SmtpPasswordProtector(Options.Create(new EmailOptions { EncryptionKey = new string('o', 40) }));

        var withoutKey = await Assert.ThrowsAsync<ConflictException>(() => Send(protector: none));
        var withOtherKey = await Assert.ThrowsAsync<ConflictException>(() => Send(protector: other));

        Assert.Equal("encryption_not_configured", withoutKey.Code);
        Assert.Equal("password_unreadable", withOtherKey.Code);
        Assert.Empty(_transport.ReceivedCalls());
    }

    [Fact]
    public async Task Test_OverTheLimit_IsRefused_AndSendsNothing()
    {
        _throttle.TryTake(default).ReturnsForAnyArgs(false);

        var exception = await Assert.ThrowsAsync<AppException>(() => Send());

        Assert.Equal((429, "too_many_test_emails"), (exception.StatusCode, exception.Code));
        Assert.Empty(_transport.ReceivedCalls());
    }

    // --- Logs -----------------------------------------------------------------------------------------

    [Fact]
    public async Task Nothing_PrivateIsLogged()
    {
        await Service().CreateAsync(Request(), default);
        await Service().UpdateAsync(ConfigId, Request(), default);
        _transport.SendAsync(default!, default!, default)
            .ReturnsForAnyArgs(new SmtpOutcome(SmtpFailure.RecipientRejected, "550 someone@example.org unknown"));
        await Send();

        Assert.NotEmpty(_logger.Lines);
        foreach (var secret in new[] { Password, "mailer@example.com", "smtp.example.com", "news@example.com", "someone@example.org" })
        {
            Assert.DoesNotContain(_logger.Lines, line => line.Contains(secret, StringComparison.OrdinalIgnoreCase));
        }
    }

    private sealed class CapturingLogger : ILogger<EmailHostingService>
    {
        public List<string> Lines { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add(formatter(state, exception));
    }
}
