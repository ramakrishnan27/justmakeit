using System.Text.RegularExpressions;
using Platform.Contact.Models;
using Platform.Helpers.Utilities;

namespace Platform.Contact.Services;

/// <summary>
/// The checks on one contact, the same for a row of an uploaded file and for the form that adds or edits one. Only the name is
/// required; anything else that is given has to be right. The limits are the ones the table of <c>020_campaigns.sql</c> enforces.
/// </summary>
public static partial class ContactRules
{
    public const int MaxText = 200;

    /// <summary>The values in the order they are checked: the name the API's field has, and the words a person reads.</summary>
    public static readonly IReadOnlyList<(string Field, string Label)> Fields =
    [
        ("name", "Customer Name"),
        ("email", "Customer Email"),
        ("mobile", "Mobile Number"),
        ("location", "Location"),
        ("productName", "Product Name"),
        ("clientName", "Client Name"),
        ("status", "Status")
    ];

    private const int NameAt = 0;
    private const int EmailAt = 1;
    private const int MobileAt = 2;
    private const int StatusAt = 6;

    /// <summary>
    /// Checks and normalizes the seven values, given in the order of <see cref="Fields"/>. Each thing that is wrong is told to
    /// <paramref name="problem"/> with the position of its field; the result is null when anything was.
    /// </summary>
    public static ContactValues? Check(IReadOnlyList<string?> sent, Action<int, string> problem)
    {
        // Null where nothing was given, or what was given cannot be used.
        var values = new string?[Fields.Count];
        var wrong = false;

        void Report(int field, string message)
        {
            wrong = true;
            problem(field, message);
        }

        for (var i = 0; i < values.Length; i++)
        {
            var value = sent[i]?.Trim() ?? string.Empty;

            if (value.Length == 0)
            {
                if (i == NameAt)
                {
                    Report(i, $"{Fields[i].Label} is empty.");
                }
            }
            else if (value.Length > MaxText)
            {
                Report(i, $"{Fields[i].Label} is longer than {MaxText} characters.");
            }
            else if (value.Any(char.IsControl))
            {
                Report(i, $"{Fields[i].Label} must be on one line.");
            }
            else
            {
                values[i] = value;
            }
        }

        string? email = null;
        if (values[EmailAt] is { } address && !EmailAddressHelper.TryNormalize(address, out email))
        {
            Report(EmailAt, "Customer Email is not an email address.");
        }

        string? mobile = null;
        if (values[MobileAt] is { } number)
        {
            mobile = MobilePunctuation().Replace(number, string.Empty);
            if (!Mobile().IsMatch(mobile))
            {
                Report(MobileAt, "Mobile Number is not a phone number of 7 to 15 digits. If a spreadsheet shows it like 9.19E+11, format the column as text.");
            }
        }

        var status = values[StatusAt]?.ToLowerInvariant();
        if (status is not null && !ContactStatuses.All.Contains(status))
        {
            Report(StatusAt, "Status must be active, inactive or unsubscribed.");
        }

        return wrong
            ? null
            : new ContactValues(values[NameAt]!, email, mobile, values[3], values[4], values[5], status);
    }

    [GeneratedRegex(@"[\s\-().]")]
    private static partial Regex MobilePunctuation();

    [GeneratedRegex(@"^\+?[0-9]{7,15}\z")]
    private static partial Regex Mobile();
}
