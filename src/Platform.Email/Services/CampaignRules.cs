using System.Text.Json;
using Platform.Email.DTOs;
using Platform.Email.Models;
using Platform.Helpers.RichText;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// The checks on a campaign that need nothing but what was sent. The limits are the ones the table of <c>020_campaigns.sql</c>
/// enforces. The name, subject and preview text are single lines: the last two will go into mail headers.
/// </summary>
public static class CampaignRules
{
    public const int MaxName = 120;
    public const int MaxSubject = 200;
    public const int MaxPreviewText = 150;
    public const int MaxAudienceValues = 100;
    public const int MaxAudienceValue = 200;

    /// <summary>A schedule must be at least this far ahead, and no further than <see cref="MaxAhead"/>.</summary>
    public static readonly TimeSpan MinAhead = TimeSpan.FromMinutes(1);

    public static readonly TimeSpan MaxAhead = TimeSpan.FromDays(365);

    /// <summary>What a draft without a message holds.</summary>
    private const string EmptyDocument = """{"type":"doc","content":[{"type":"paragraph"}]}""";

    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>The values to store, or null after adding every problem to <paramref name="errors"/>.</summary>
    public static CampaignValuesToSave? Check(SaveCampaignRequest request, DateTimeOffset now, ValidationErrors errors)
    {
        if (request.WorkspaceId is null || request.WorkspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        var channel = request.Channel ?? CampaignValues.Email;
        if (!CampaignValues.Channels.Contains(channel))
        {
            errors.Add("channel", "That is not a kind of campaign.");
        }

        var name = Line(request.Name, "name", "Campaign name", MaxName, required: true, errors);
        // The subject line may be left empty: the name is used.
        var subject = Line(string.IsNullOrWhiteSpace(request.Subject) ? request.Name : request.Subject, "subject", "Subject line", MaxSubject, required: true, errors);
        var previewText = Line(request.PreviewText, "previewText", "Preview text", MaxPreviewText, required: false, errors);
        var (document, text) = Body(request.BodyDoc, errors);
        var audience = Audience(request.Audience, errors);

        if (request.ScheduledAt is { } at && at > now + MaxAhead)
        {
            errors.Add("scheduledAt", "Choose a time within the next year.");
        }

        return errors.Any
            ? null
            : new CampaignValuesToSave(
                request.WorkspaceId!.Value,
                channel,
                name!,
                subject!,
                previewText!,
                document!,
                text!,
                JsonSerializer.Serialize(audience, Json),
                request.ScheduledAt?.ToUniversalTime());
    }

    /// <summary>The audience with spaces trimmed and repeats (in any letter case) left out. Problems go to <c>audience</c>.</summary>
    public static CampaignAudience Audience(CampaignAudienceRequest? request, ValidationErrors errors) =>
        request is null
            ? CampaignAudience.Everyone
            : new CampaignAudience(
                Values(request.Locations, errors),
                Values(request.ProductNames, errors),
                Values(request.ClientNames, errors));

    /// <summary>Whether a time may be scheduled now; adds the reason to <c>scheduledAt</c> when it may not.</summary>
    public static void CheckScheduleTime(DateTimeOffset? at, DateTimeOffset now, ValidationErrors errors)
    {
        if (at is null)
        {
            errors.Add("scheduledAt", "Choose the date and time.");
        }
        else if (at < now + MinAhead)
        {
            errors.Add("scheduledAt", "Choose a time at least a minute from now.");
        }
        else if (at > now + MaxAhead)
        {
            errors.Add("scheduledAt", "Choose a time within the next year.");
        }
    }

    private static List<string> Values(IReadOnlyList<string?>? values, ValidationErrors errors)
    {
        var result = new List<string>();
        if (values is null)
        {
            return result;
        }

        if (values.Count > MaxAudienceValues)
        {
            errors.Add("audience", $"Choose at most {MaxAudienceValues} values of one kind.");
            return result;
        }

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var value in values)
        {
            var trimmed = value?.Trim() ?? string.Empty;
            if (trimmed.Length == 0 || trimmed.Length > MaxAudienceValue || trimmed.Any(char.IsControl))
            {
                errors.Add("audience", "The audience holds a value that is not one.");
                return result;
            }

            if (seen.Add(trimmed))
            {
                result.Add(trimmed);
            }
        }

        return result;
    }

    private static string? Line(string? value, string field, string label, int max, bool required, ValidationErrors errors)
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

    private static (string? Document, string? Text) Body(JsonElement? document, ValidationErrors errors)
    {
        if (document is null || document.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
        {
            return (EmptyDocument, string.Empty);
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
        if (text.Length > RichTextDocument.MaxTextLength)
        {
            errors.Add("bodyDoc", "The text is too long.");
            return (null, null);
        }

        return (document.Value.GetRawText(), text);
    }
}
