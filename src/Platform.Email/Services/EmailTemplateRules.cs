using System.Text.Json;
using Platform.Email.DTOs;
using Platform.Email.Models;
using Platform.Helpers.RichText;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// The checks on a template that need nothing but what was sent. The limits are the ones the table of
/// <c>019_email_templates.sql</c> enforces (a test compares them). The name, subject and preview text are single lines without control
/// characters: the subject and preview text will go into mail headers, where a line break would let a person add headers of their own.
/// </summary>
public static class EmailTemplateRules
{
    public const int MaxName = 120;
    public const int MaxSubject = 200;
    public const int MaxPreviewText = 150;

    private const string BodyNeeded = "Write the email before saving.";

    /// <summary>The values to store, or null after adding every problem to <paramref name="errors"/>.</summary>
    public static EmailTemplateValues? Check(SaveEmailTemplateRequest request, ValidationErrors errors)
    {
        var name = Line(request.Name, "name", "Name", MaxName, required: true, errors);
        // The subject may be left empty: the name is used, as for the Site admin's designs.
        var subject = Line(string.IsNullOrWhiteSpace(request.Subject) ? request.Name : request.Subject, "subject", "Subject", MaxSubject, required: true, errors);
        var previewText = Line(request.PreviewText, "previewText", "Preview text", MaxPreviewText, required: false, errors);
        var (document, text) = Body(request.BodyDoc, errors);

        return errors.Any ? null : new EmailTemplateValues(name!, subject!, previewText!, document!, text!);
    }

    /// <summary>One trimmed line without control characters (shared with the library designs).</summary>
    internal static string? Line(string? value, string field, string label, int max, bool required, ValidationErrors errors)
    {
        var trimmed = value?.Trim() ?? string.Empty;
        if (required && trimmed.Length == 0)
        {
            errors.Add(field, $"{label} is required.");
            return null;
        }

        if (trimmed.Length > max)
        {
            errors.Add(field, $"{label} must be at most {max} characters.");
            return null;
        }

        if (trimmed.Any(char.IsControl))
        {
            errors.Add(field, $"{label} must be on one line.");
            return null;
        }

        return trimmed;
    }

    /// <summary>The checked document and its plain text (shared with the library designs).</summary>
    internal static (string? Document, string? Text) Body(JsonElement? document, ValidationErrors errors)
    {
        if (document is null || document.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
        {
            errors.Add("bodyDoc", BodyNeeded);
            return (null, null);
        }

        var documentErrors = new ValidationErrors();
        RichTextDocument.Validate(document, "bodyDoc", documentErrors, email: true);
        if (documentErrors.Any)
        {
            foreach (var message in documentErrors.ToDictionary()["bodyDoc"])
            {
                errors.Add("bodyDoc", message);
            }

            return (null, null);
        }

        var text = RichTextDocument.ToPlainText(document.Value);
        if (text.Length == 0)
        {
            errors.Add("bodyDoc", BodyNeeded);
            return (null, null);
        }

        if (text.Length > RichTextDocument.MaxTextLength)
        {
            errors.Add("bodyDoc", "The text is too long.");
            return (null, null);
        }

        return (document.Value.GetRawText(), text);
    }

    /// <summary>
    /// The name of the <paramref name="attempt"/>th copy of a template: "Copy of X", then "Copy of X (2)" and so on, cut to the
    /// longest name the table takes without leaving a space at the end.
    /// </summary>
    public static string CopyName(string name, int attempt)
    {
        var suffix = attempt <= 1 ? string.Empty : $" ({attempt})";
        var body = $"Copy of {name}";
        var room = MaxName - suffix.Length;
        if (body.Length > room)
        {
            // Never cut a surrogate pair (an emoji) in half: that would not be text any more.
            var cut = char.IsHighSurrogate(body[room - 1]) ? room - 1 : room;
            body = body[..cut].TrimEnd();
        }

        return body + suffix;
    }
}
