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
/// templates, and campaigns, which are sent at their scheduled time with an unsubscribe link in each email. The customers a campaign
/// goes to are kept by Platform.Contact: campaigns read their table, and this project does not reference that one.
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
        // The canvas of an email a member drew (the Canva-style editor), kept beside the email, which is one picture.
        services.AddScoped<IEmailLayoutRepository, EmailLayoutRepository>();
        services.AddScoped<IEmailLayoutService, EmailLayoutService>();
        // Pictures inside an email: uploaded by the editor, sent inside the message.
        services.AddScoped<IEmailImageRepository, EmailImageRepository>();
        services.AddScoped<IEmailImageService, EmailImageService>();
        // The platform library of ready-made designs: the Site admin builds them, a member starts a template from one.
        services.AddScoped<IEmailLibraryRepository, EmailLibraryRepository>();
        services.AddScoped<IEmailLibraryAdminService, EmailLibraryAdminService>();
        services.AddScoped<IEmailLibraryCatalogService, EmailLibraryCatalogService>();
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<ICampaignRepository, CampaignRepository>();
        services.AddScoped<ICampaignService, CampaignService>();
        // Sending: the worker that finds due campaigns, and what the unsubscribe link of each email does.
        services.AddScoped<ICampaignSendRepository, CampaignSendRepository>();
        services.AddScoped<ISuppressionRepository, CampaignSendRepository>();
        services.AddSingleton<IUnsubscribeTokens, UnsubscribeTokens>();
        // Opens and clicks, and the report of a campaign that shows them.
        services.AddSingleton<ITrackingTokens, TrackingTokens>();
        services.AddScoped<ITrackingRepository, CampaignSendRepository>();
        services.AddScoped<ICampaignLogRepository, CampaignLogRepository>();
        services.AddScoped<ICampaignLogService, CampaignLogService>();
        services.AddScoped<ICampaignSender, CampaignSender>();
        services.AddHostedService<CampaignSendWorker>();
        // What Content Studio's list shows of email templates (it may not reference this project).
        services.AddScoped<IEmailContentCatalog, EmailContentCatalog>();

        // Makes this assembly's controllers part of the app without relying on assembly scanning, as the Auth module does.
        services.AddControllers().AddApplicationPart(typeof(EmailModule).Assembly);

        return services;
    }
}
