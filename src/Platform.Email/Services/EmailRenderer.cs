using System.Net;
using System.Text;
using System.Text.Json;
using Platform.Helpers.RichText;

namespace Platform.Email.Services;

/// <summary>
/// Turns a template into the HTML of the email: the preview now, and the message itself when sending is built, so what is previewed
/// is what is sent. The document is data that the validator has already accepted, and nothing from it is trusted here either: every
/// piece of text and every address is encoded, a link is written only for an http, https or mailto address, and a part this class does
/// not know is left out. Styles are written on each element because mail clients ignore style sheets. Pure: nothing is read or sent.
/// </summary>
public static class EmailRenderer
{
    private const string TextStyle = "font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1a1d21;";
    private const string BlockSpace = "margin:0 0 16px;";
    private const string LinkStyle = "color:#1f7a55;text-decoration:underline;";

    /// <param name="unsubscribeUrl">When sending: a line with this link is added under the message.</param>
    /// <param name="senderName">Who the recipient is told the email is from.</param>
    public static string ToHtml(
        string subject, string previewText, JsonElement bodyDoc, string? unsubscribeUrl = null, string? senderName = null)
    {
        var html = new StringBuilder(4096);
        html.Append("<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n")
            .Append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n")
            .Append("<title>").Append(Encode(subject)).Append("</title>\n</head>\n")
            .Append("<body style=\"margin:0;padding:0;background:#f2f2ee;\">\n");

        if (previewText.Length > 0)
        {
            // Read by the inbox list, not shown in the message.
            html.Append("<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;\">").Append(Encode(previewText)).Append("</div>\n");
        }

        html.Append("<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" style=\"background:#f2f2ee;\">\n")
            .Append("<tr><td align=\"center\" style=\"padding:24px 12px;\">\n")
            .Append("<table role=\"presentation\" width=\"600\" cellpadding=\"0\" cellspacing=\"0\" style=\"width:100%;max-width:600px;background:#ffffff;border-radius:8px;\">\n")
            .Append("<tr><td style=\"padding:32px 24px;text-align:left;overflow-wrap:anywhere;").Append(TextStyle).Append("\">\n");

        Children(html, bodyDoc, depth: 0, insideItem: false);

        html.Append("\n</td></tr>\n</table>\n");
        if (unsubscribeUrl is not null)
        {
            html.Append("<p style=\"margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#55595f;\">")
                .Append("You are receiving this email from ").Append(Encode(senderName ?? "the sender")).Append(". ")
                .Append("<a href=\"").Append(Encode(unsubscribeUrl))
                .Append("\" style=\"color:#55595f;text-decoration:underline;\">Unsubscribe</a></p>\n");
        }

        html.Append("</td></tr>\n</table>\n</body>\n</html>\n");
        return html.ToString();
    }

    private static string Encode(string text) => WebUtility.HtmlEncode(text);

    private static void Children(StringBuilder html, JsonElement node, int depth, bool insideItem)
    {
        // The validator refuses anything deeper; this is only so that a bad document can never recurse without end.
        if (depth > RichTextDocument.MaxDepth || node.ValueKind != JsonValueKind.Object
            || !node.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var child in content.EnumerateArray())
        {
            Node(html, child, depth + 1, insideItem);
        }
    }

    private static void Node(StringBuilder html, JsonElement node, int depth, bool insideItem)
    {
        if (node.ValueKind != JsonValueKind.Object || !node.TryGetProperty("type", out var typeProperty))
        {
            return;
        }

        // Inside a list item a paragraph has no space of its own, or every item would stand apart.
        var space = insideItem ? "margin:0;" : BlockSpace;

        switch (typeProperty.GetString())
        {
            case "paragraph":
                html.Append("<p style=\"").Append(space).Append("\">");
                var before = html.Length;
                Children(html, node, depth, insideItem);
                if (html.Length == before)
                {
                    html.Append("&nbsp;"); // an empty line stays a line
                }

                html.Append("</p>");
                break;

            case "heading":
                var level = Math.Clamp(Number(node, "level", 1), 1, 3);
                var size = level == 1 ? "24px" : level == 2 ? "20px" : "17px";
                html.Append("<h").Append(level).Append(" style=\"").Append(BlockSpace).Append("font-size:").Append(size).Append(";line-height:1.3;\">");
                Children(html, node, depth, insideItem);
                html.Append("</h").Append(level).Append('>');
                break;

            case "bulletList":
                html.Append("<ul style=\"").Append(space).Append("padding-left:24px;\">");
                Children(html, node, depth, insideItem);
                html.Append("</ul>");
                break;

            case "orderedList":
                var start = Math.Max(0, Number(node, "start", 1));
                html.Append("<ol");
                if (start != 1)
                {
                    html.Append(" start=\"").Append(start).Append('"');
                }

                html.Append(" style=\"").Append(space).Append("padding-left:24px;\">");
                Children(html, node, depth, insideItem);
                html.Append("</ol>");
                break;

            case "listItem":
                html.Append("<li style=\"margin:0 0 4px;\">");
                Children(html, node, depth, insideItem: true);
                html.Append("</li>");
                break;

            case "blockquote":
                html.Append("<blockquote style=\"").Append(BlockSpace).Append("padding:0 0 0 12px;border-left:3px solid #c9cbc4;color:#55595f;\">");
                Children(html, node, depth, insideItem);
                html.Append("</blockquote>");
                break;

            case "hardBreak":
                html.Append("<br>");
                break;

            case "text":
                Text(html, node);
                break;
        }
    }

    private static int Number(JsonElement node, string name, int fallback) =>
        node.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
        && attrs.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)
            ? number
            : fallback;

    private static void Text(StringBuilder html, JsonElement node)
    {
        if (!node.TryGetProperty("text", out var textProperty) || textProperty.ValueKind != JsonValueKind.String)
        {
            return;
        }

        var closing = new Stack<string>();
        if (node.TryGetProperty("marks", out var marks) && marks.ValueKind == JsonValueKind.Array)
        {
            foreach (var mark in marks.EnumerateArray())
            {
                switch (mark.ValueKind == JsonValueKind.Object && mark.TryGetProperty("type", out var type) ? type.GetString() : null)
                {
                    case "bold":
                        html.Append("<strong>");
                        closing.Push("</strong>");
                        break;
                    case "italic":
                        html.Append("<em>");
                        closing.Push("</em>");
                        break;
                    case "underline":
                        html.Append("<u>");
                        closing.Push("</u>");
                        break;
                    case "link":
                        var href = mark.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
                                   && attrs.TryGetProperty("href", out var address) && address.ValueKind == JsonValueKind.String
                            ? address.GetString()
                            : null;
                        // Anything that is not a web or mail address is just its text.
                        if (RichTextDocument.IsSafeLink(href))
                        {
                            html.Append("<a href=\"").Append(Encode(href!)).Append("\" target=\"_blank\" rel=\"noopener noreferrer\" style=\"")
                                .Append(LinkStyle).Append("\">");
                            closing.Push("</a>");
                        }

                        break;
                }
            }
        }

        html.Append(Encode(textProperty.GetString()!));
        while (closing.Count > 0)
        {
            html.Append(closing.Pop());
        }
    }
}
