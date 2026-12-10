using Microsoft.Extensions.DependencyInjection;
using Platform.Contact.Interfaces;
using Platform.Contact.Repositories;
using Platform.Contact.Services;

namespace Platform.Contact;

/// <summary>
/// The customers of each product (company) or client (agency): the list, adding and editing one, and the CSV upload. Contacts that
/// come from other systems belong here too. Campaigns (the Email channel) read the <c>contacts</c> table but do not reference this
/// project. Depends on Platform.Core only, and never uses the Auth folder's namespace.
/// </summary>
public static class ContactModule
{
    public static IServiceCollection AddContactModule(this IServiceCollection services)
    {
        services.AddScoped<IContactRepository, ContactRepository>();
        services.AddScoped<IContactService, ContactService>();

        // Makes this assembly's controllers part of the app without relying on assembly scanning, as the Auth module does.
        services.AddControllers().AddApplicationPart(typeof(ContactModule).Assembly);

        return services;
    }
}
