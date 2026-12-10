using System.Text;
using Platform.Contact.DTOs;
using Platform.Contact.Models;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Utilities;

namespace Platform.Contact.Services;

/// <summary>What was read from an uploaded file: the rows that are fine, and what is wrong with the others.</summary>
public sealed record ContactFile(IReadOnlyList<ContactValues> Rows, int Rejected, IReadOnlyList<ContactRowProblem> Problems);

/// <summary>
/// Reads the customer file (CSV). Only the Customer Name column has to be there and filled in; the other columns may be left out or
/// left empty, and columns it does not know are ignored. A row with something wrong is left out and reported, and the others are
/// imported. The organization and the product or client are NOT read from the file: the server sets them, so a file cannot put a
/// customer into anybody else's list.
/// </summary>
public static class ContactImport
{
    public const int MaxRows = 20_000;
    public const long MaxFileBytes = 5 * 1024 * 1024;
    public const int MaxProblemsReported = 100;

    public const string SampleCsv =
        "Customer Name,Customer Email,Mobile Number,Location,Product Name,Client Name,Status\r\n" +
        "Asha Raman,asha@example.com,+919876543210,Chennai,Starter plan,Northwind Foods,active\r\n";

    // The columns, each with the headings that mean it, in the order of ContactRules.Fields: the name, which is required, first. A
    // heading is compared without spaces, punctuation or letter case.
    private static readonly (string Label, string[] Names)[] Columns =
    [
        ("Customer Name", ["customername", "name", "fullname"]),
        ("Customer Email", ["customeremail", "customeremailid", "email", "emailid", "emailaddress"]),
        ("Mobile Number", ["mobilenumber", "customermobilenumber", "customermobile", "mobile", "phone", "phonenumber"]),
        ("Location", ["location", "city"]),
        ("Product Name", ["productname", "product"]),
        ("Client Name", ["clientname", "client"]),
        ("Status", ["status"])
    ];

    public static async Task<ContactFile> ReadAsync(Stream stream, CancellationToken cancellationToken)
    {
        var rows = new List<ContactValues>();
        var problems = new List<ContactRowProblem>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var rejected = 0;
        string?[]? headers = null;

        await foreach (var row in CsvReaderHelper.ReadRowsAsync(stream, MaxRows, cancellationToken))
        {
            headers ??= MapColumns(row);

            var values = Check(row, headers, out var problem);
            if (values is not null && !seen.Add(ContactIdentity.Of(values.FullName, values.Email, values.Mobile)))
            {
                problem = values.Email is null
                    ? "An earlier row of this file has the same name and mobile number."
                    : "The email address is already used by an earlier row of this file.";
                values = null;
            }

            if (values is not null)
            {
                rows.Add(values);
                continue;
            }

            rejected++;
            if (problems.Count < MaxProblemsReported)
            {
                problems.Add(new ContactRowProblem(row.RowNumber, problem!));
            }
        }

        if (headers is null)
        {
            throw new BadRequestException("The file has no customers. It needs a heading row and at least one row below it.", "csv_empty");
        }

        return new ContactFile(rows, rejected, problems);
    }

    // The heading in the file that holds each column, in the order of Columns; null for a column the file does not have.
    private static string?[] MapColumns(CsvRow row)
    {
        var byName = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var heading in row.Values.Keys)
        {
            byName.TryAdd(Simplify(heading), heading);
        }

        var found = Columns
            .Select(column => column.Names.Where(byName.ContainsKey).Select(name => byName[name]).FirstOrDefault())
            .ToArray();

        return found[0] is not null
            ? found
            : throw new BadRequestException($"The file is missing these columns: {Columns[0].Label}.", "csv_missing_columns");
    }

    private static string Simplify(string heading)
    {
        var name = new StringBuilder(heading.Length);
        foreach (var character in heading)
        {
            if (char.IsAsciiLetterOrDigit(character))
            {
                name.Append(char.ToLowerInvariant(character));
            }
        }

        return name.ToString();
    }

    private static ContactValues? Check(CsvRow row, string?[] headers, out string? problem)
    {
        string? first = null;
        var values = ContactRules.Check(
            [.. headers.Select(heading => heading is null ? null : row.Get(heading))], (_, message) => first ??= message);
        problem = first;
        return values;
    }
}
