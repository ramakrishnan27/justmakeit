using Platform.Email.DTOs;
using Platform.Email.Models;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// The checks on a library design that need nothing but what was sent. The limits are the ones the table of
/// <c>025_email_library.sql</c> enforces (a test compares them). A design is an email, so its subject, preview text and message follow
/// the rules of an email template; the description is one more line, shown on the card.
/// </summary>
public static class EmailLibraryRules
{
    public const int MaxName = EmailTemplateRules.MaxName;
    public const int MaxDescription = 300;
    public const int MaxSubject = EmailTemplateRules.MaxSubject;
    public const int MaxPreviewText = EmailTemplateRules.MaxPreviewText;

    /// <summary>
    /// The largest canvas layout, in bytes of its JSON as sent. The CHECK of 026_email_library_layouts.sql allows 1 MiB of the text PostgreSQL
    /// writes back, which spaces the JSON out (about a tenth more), so the limit leaves room for that.
    /// </summary>
    public const int MaxLayoutBytes = 700_000;

    /// <summary>The largest request that carries a layout: the layout itself plus the envelope around it. Shared by every layout endpoint.</summary>
    public const long MaxLayoutRequestBytes = 1_100_000;

    /// <summary>The values to store, or null after adding every problem to <paramref name="errors"/>.</summary>
    public static EmailLibraryValues? Check(SaveLibraryTemplateRequest request, ValidationErrors errors)
    {
        var name = EmailTemplateRules.Line(request.Name, "name", "Name", MaxName, required: true, errors);
        var description = EmailTemplateRules.Line(request.Description, "description", "Description", MaxDescription, required: false, errors);
        // A design the canvas editor builds has no subject of its own (the member who uses it writes theirs): it carries its name.
        var subject = EmailTemplateRules.Line(
            string.IsNullOrWhiteSpace(request.Subject) ? request.Name : request.Subject, "subject", "Subject", MaxSubject, required: true, errors);
        var previewText = EmailTemplateRules.Line(request.PreviewText, "previewText", "Preview text", MaxPreviewText, required: false, errors);
        var (document, text) = EmailTemplateRules.Body(request.BodyDoc, errors);

        return errors.Any ? null : new EmailLibraryValues(name!, description!, subject!, previewText!, document!, text!);
    }
}
