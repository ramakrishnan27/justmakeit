using System.Text.RegularExpressions;
using Platform.Email.Models;
using Platform.Helpers.Utilities;

namespace Platform.Email.Services;

/// <summary>
/// The checks on one contact, the same for a row of an uploaded file and for the form that adds or edits one. Every value is
/// required. The limits are the ones the table of <c>020_campaigns.sql</c> enforces.
/// </summary>
public static partial class ContactRules
{
    public const int MaxUid = 100;
    public const int MaxText = 200;

    /// <summary>The values in the order they are checked: the name the API's field has, and the words a person reads.</summary>
    public static readonly IReadOnlyList<(string Field, string Label)> Fields =
    [
        ("uid", "UID"),
        ("name", "Customer Name"),
        ("email", "Customer Email"),
        ("mobile", "Mobile Number"),
        ("location", "Location"),
        ("productName", "Product Name"),
        ("clientName", "Client Name"),
        ("status", "Status")
    ];

    /// <summary>
    /// Checks and normalizes the eight values, given in the order of <see cref="Fields"/>. Each thing that is wrong is told to
    /// <paramref name="problem"/> with the position of its field; the result is null when anything was.
    /// </summary>
    public static ContactValues? Check(IReadOnlyList<string?> sent, Action<int, string> problem)
    {
        var values = new string[Fields.Count];
        var usable = new bool[Fields.Count];
        var wrong = false;

        void Report(int field, string message)
        {
            wrong = true;
            problem(field, message);
        }

        for (var i = 0; i < values.Length; i++)
        {
            values[i] = sent[i]?.Trim() ?? string.Empty;
            var max = i == 0 ? MaxUid : MaxText;

            if (values[i].Length == 0)
            {
                Report(i, $"{Fields[i].Label} is empty.");
            }
            else if (values[i].Length > max)
            {
                Report(i, $"{Fields[i].Label} is longer than {max} characters.");
            }
            else if (values[i].Any(char.IsControl))
            {
                Report(i, $"{Fields[i].Label} must be on one line.");
            }
            else
            {
                usable[i] = true;
            }
        }

        string? email = null;
        if (usable[2] && !EmailAddressHelper.TryNormalize(values[2], out email))
        {
            Report(2, "Customer Email is not an email address.");
        }

        var mobile = MobilePunctuation().Replace(values[3], string.Empty);
        if (usable[3] && !Mobile().IsMatch(mobile))
        {
            Report(3, "Mobile Number is not a phone number of 7 to 15 digits. If a spreadsheet shows it like 9.19E+11, format the column as text.");
        }

        var status = values[7].ToLowerInvariant();
        if (usable[7] && !CampaignValues.ContactStatuses.Contains(status))
        {
            Report(7, "Status must be active, inactive or unsubscribed.");
        }

        return wrong
            ? null
            : new ContactValues(values[0], values[1], email!, mobile, values[4], values[5], values[6], status);
    }

    [GeneratedRegex(@"[\s\-().]")]
    private static partial Regex MobilePunctuation();

    [GeneratedRegex(@"^\+?[0-9]{7,15}\z")]
    private static partial Regex Mobile();
}
