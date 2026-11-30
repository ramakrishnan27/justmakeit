using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Platform.Email.Interfaces;
using Platform.Email.Providers;
using Platform.Email.Repositories;
using Platform.Email.Services;
using Platform.Email.Settings;
using Platform.Email.Workers;
using Platform.Helpers.ContentList;

namespace Platform.Email;

/// <summary>
/// The Email channel. So far: the email hosting (SMTP) settings of each product or client, sending a test email with them, email
/// templates, the customer lists, and campaigns, which are sent at their scheduled time with an unsubscribe link in each email.
/// Depends on Platform.Core only, and never uses the Auth folder's namespace.
/// </summary>
public static class EmailModule
{
    public static IServiceCollection AddEmailChannel(this IServiceCollection services)
    {
        // Read lazily (options pattern), so a test or a deployment can override it, and checked when the host starts.
        services.AddOptions<EmailOptions>().BindConfiguration(EmailOptions.SectionName).ValidateOnStart();
        services.TryAddEnumerable(ServiceDescriptor.Singleton<IValidateOptions<EmailOptions>, EmailOptionsValidator>());

        services.AddSingleton<ISmtpPasswordProtector, SmtpPasswordProtector>();
        services.AddSingleton<ISmtpTransport, MailKitSmtpTransport>();
        services.AddSingleton<ITestEmailThrottle, TestEmailThrottle>();
        services.AddScoped<IEmailHostingRepository, EmailHostingRepository>();
        services.AddScoped<IEmailHostingService, EmailHostingService>();
        services.AddScoped<IEmailTemplateRepository, EmailTemplateRepository>();
        services.AddScoped<IEmailTemplateService, EmailTemplateService>();
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<ICampaignRepository, CampaignRepository>();
        services.AddScoped<ICampaignService, CampaignService>();
        services.AddScoped<IContactRepository, ContactRepository>();
        services.AddScoped<IContactService, ContactService>();
        // Sending: the worker that finds due campaigns, and what the unsubscribe link of each email does.
        services.AddScoped<ICampaignSendRepository, CampaignSendRepository>();
        services.AddScoped<ISuppressionRepository, CampaignSendRepository>();
        services.AddSingleton<IUnsubscribeTokens, UnsubscribeTokens>();
        services.AddScoped<ICampaignSender, CampaignSender>();
        services.AddHostedService<CampaignSendWorker>();
        // What Content Studio's list shows of email templates (it may not reference this project).
        services.AddScoped<IEmailContentCatalog, EmailContentCatalog>();

        // Makes this assembly's controllers part of the app without relying on assembly scanning, as the Auth module does.
        services.AddControllers().AddApplicationPart(typeof(EmailModule).Assembly);

        return services;
    }
}
