using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using NSubstitute;
using Platform.Email.Controllers;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Providers;
using Platform.Email.Services;
using Platform.Email.Settings;
using Platform.Helpers.Constants;
using Platform.Helpers.Tenancy;
using Platform.Infrastructure.Data;

namespace Platform.Email.Tests;

public sealed class SmtpPasswordProtectorTests
{
    private static readonly Guid Agency = Guid.NewGuid();
    private static readonly Guid Config = Guid.NewGuid();

    private static SmtpPasswordProtector Protector(string key) => new(Options.Create(new EmailOptions { EncryptionKey = key }));

    [Theory]
    [InlineData("p")]
    [InlineData("a longer password with spaces and ünïcode ✓")]
    public void WhatIsProtected_OpensAgain(string password)
    {
        var protector = Protector(new string('a', 32));

        Assert.Equal(password, protector.Unprotect(protector.Protect(password, Agency, Config), Agency, Config));
    }

    [Fact]
    public void TheSamePassword_IsNeverStoredTheSameWayTwice()
    {
        var protector = Protector(new string('a', 32));

        Assert.NotEqual(protector.Protect("same", Agency, Config), protector.Protect("same", Agency, Config));
    }

    [Fact]
    public void AValueMovedToAnotherRowOrOrganization_DoesNotOpen()
    {
        var protector = Protector(new string('a', 32));
        var stored = protector.Protect("secret", Agency, Config);

        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(stored, Agency, Guid.NewGuid()));
        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(stored, Guid.NewGuid(), Config));
    }

    [Fact]
    public void AChangedValue_OrAnotherKey_DoesNotOpen()
    {
        var protector = Protector(new string('a', 32));
        var stored = protector.Protect("secret", Agency, Config);

        Assert.ThrowsAny<CryptographicException>(() => Protector(new string('b', 32)).Unprotect(stored, Agency, Config));

        stored[^1] ^= 1;
        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect(stored, Agency, Config));
        Assert.ThrowsAny<CryptographicException>(() => protector.Unprotect([1, 2, 3], Agency, Config));
    }

    [Fact]
    public void WithoutAKey_NothingIsProtected()
    {
        var protector = Protector(string.Empty);

        Assert.False(protector.IsConfigured);
        Assert.Throws<InvalidOperationException>(() => protector.Protect("secret", Agency, Config));
    }

    [Fact]
    public void TheShortestPassword_StillMeetsTheColumnsMinimum()
    {
        // ck_email_hosting_password in 018_email_hosting.sql asks for at least 30 bytes.
        Assert.Equal(30, Protector(new string('a', 32)).Protect("p", Agency, Config).Length);
    }
}

public sealed class EmailOptionsTests
{
    [Theory]
    [InlineData("", true)]
    [InlineData("short", false)]
    [InlineData("0123456789012345678901234567890", false)]   // 31 bytes
    [InlineData("01234567890123456789012345678901", true)]   // 32 bytes
    public void TheKeyIsEmpty_OrLongEnough(string key, bool valid)
    {
        var result = new EmailOptionsValidator().Validate(null, new EmailOptions { EncryptionKey = key });

        Assert.Equal(valid, result.Succeeded);
        if (!valid)
        {
            Assert.DoesNotContain(key, result.FailureMessage);
        }
    }
}

public sealed class SendingOptionsTests
{
    [Fact]
    public void ByDefault_NothingPrivateIsConnectedTo()
    {
        Assert.False(new EmailOptions().AllowPrivateHosts);
        Assert.True(new EmailOptionsValidator().Validate(null, new EmailOptions()).Succeeded);
    }

    [Theory]
    [InlineData(4, 5, false)]
    [InlineData(121, 5, false)]
    [InlineData(20, 0, false)]
    [InlineData(20, 101, false)]
    [InlineData(5, 1, true)]
    [InlineData(120, 100, true)]
    public void TheTimeoutAndTheLimit_StayInRange(int seconds, int perMinute, bool valid) =>
        Assert.Equal(
            valid,
            new EmailOptionsValidator().Validate(null, new EmailOptions { SendTimeoutSeconds = seconds, TestsPerMinute = perMinute }).Succeeded);
}

public sealed class ModuleTests
{
    private static ServiceProvider Provider(string? key = null)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Email:EncryptionKey"] = key })
            .Build());
        services.AddSingleton(Substitute.For<IDbConnectionFactory>());
        services.AddScoped<ITenantContext, TenantContext>();
        services.AddEmailChannel();
        return services.BuildServiceProvider(new ServiceProviderOptions { ValidateScopes = true });
    }

    [Fact]
    public void TheModule_RegistersWhatTheControllerNeeds_AndAddsItToTheApp()
    {
        using var provider = Provider();
        using var scope = provider.CreateScope();

        Assert.NotNull(scope.ServiceProvider.GetRequiredService<IEmailHostingService>());
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<IEmailHostingRepository>());
        Assert.IsType<MailKitSmtpTransport>(scope.ServiceProvider.GetRequiredService<ISmtpTransport>());
        Assert.NotNull(scope.ServiceProvider.GetRequiredService<ITestEmailThrottle>());
        Assert.False(scope.ServiceProvider.GetRequiredService<ISmtpPasswordProtector>().IsConfigured);
        Assert.Contains(
            provider.GetRequiredService<ApplicationPartManager>().ApplicationParts.OfType<AssemblyPart>(),
            part => part.Assembly == typeof(EmailModule).Assembly);
    }

    [Fact]
    public void TheKeyIsReadFromTheConfiguration()
    {
        using var provider = Provider(new string('z', 40));

        Assert.True(provider.GetRequiredService<ISmtpPasswordProtector>().IsConfigured);
    }
}

public sealed class ControllerAndSchemaTests
{
    private static MethodInfo[] Actions() =>
        [.. typeof(EmailHostingController)
            .GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(method => method.GetCustomAttributes().OfType<HttpMethodAttribute>().Any())];

    [Fact]
    public void EveryEndpoint_ReadingIncluded_NeedsTheManagePermission_AndIsNeverCached()
    {
        var actions = Actions();

        Assert.Equal(5, actions.Length);
        foreach (var action in actions)
        {
            Assert.Equal(
                PolicyNames.PermissionPrefix + PermissionKeys.EmailHostingManage,
                action.GetCustomAttributes<AuthorizeAttribute>().Single().Policy);
            Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>());
            Assert.True(action.GetCustomAttribute<ResponseCacheAttribute>()!.NoStore);
        }
    }

    [Fact]
    public void TheRoutes_AreUnderV1EmailHosting()
    {
        Assert.Equal("v1/email/hosting", typeof(EmailHostingController).GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.Equal(
            ["DELETE {id:guid}", "GET ", "POST ", "POST {id:guid}/test", "PUT {id:guid}"],
            Actions()
                .Select(action => action.GetCustomAttributes().OfType<HttpMethodAttribute>().Single())
                .Select(http => $"{http.HttpMethods.Single()} {http.Template}")
                .Order());
    }

    private static string Script()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var path = Path.Combine(directory.FullName, "src", "Platform.Core", "Infrastructure", "Migrations", "018_email_hosting.sql");
            if (File.Exists(path))
            {
                return File.ReadAllText(path);
            }
        }

        throw new FileNotFoundException("018_email_hosting.sql was not found above " + AppContext.BaseDirectory);
    }

    [Fact]
    public void TheSecurityChoices_AreTheOnesTheColumnAllows()
    {
        var allowed = Regex.Match(Script(), @"security IN \(([^)]*)\)").Groups[1].Value
            .Split(',').Select(value => value.Trim().Trim('\'')).Order();

        Assert.Equal(Enum.GetValues<SmtpSecurity>().Select(value => value.ToDb()).Order(), allowed);
    }

    [Theory]
    [InlineData("ck_email_hosting_name", EmailHostingRules.MaxName)]
    [InlineData("ck_email_hosting_host", EmailHostingRules.MaxHost)]
    [InlineData("ck_email_hosting_username", EmailHostingRules.MaxUsername)]
    [InlineData("ck_email_hosting_from_name", EmailHostingRules.MaxFromName)]
    public void TheLengthLimits_AreTheOnesTheColumnsAllow(string constraint, int max)
    {
        var match = Regex.Match(Script(), constraint + @" CHECK \(\s*char_length\(\w+\) BETWEEN 1 AND (\d+)");

        Assert.Equal(max, int.Parse(match.Groups[1].Value));
    }

    [Fact]
    public void TheTable_IsATenantTable()
    {
        var script = Script();

        Assert.Contains("ALTER TABLE email_hosting_configs ENABLE ROW LEVEL SECURITY;", script);
        Assert.Contains("ALTER TABLE email_hosting_configs FORCE ROW LEVEL SECURITY;", script);
        Assert.Contains("USING (agency_id = app_agency_id()) WITH CHECK (agency_id = app_agency_id())", script);
    }
}
