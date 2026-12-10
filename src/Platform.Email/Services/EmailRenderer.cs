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
    /// <param name="trackLink">When tracking: what to write instead of each web address of the message (see <see cref="WebLinks"/>).
    /// The unsubscribe link is never replaced.</param>
    /// <param name="openPixelUrl">When tracking: the address of the invisible picture that tells the email was opened.</param>
    /// <param name="imageSource">What to write as the address of a picture of the message, by its id: a data: address for the preview, a
    /// cid: address when sending. Null, or null for one id, and that picture is left out.</param>
    public static string ToHtml(
        string subject, string previewText, JsonElement bodyDoc, string? unsubscribeUrl = null, string? senderName = null,
        Func<string, string>? trackLink = null, string? openPixelUrl = null, Func<Guid, string?>? imageSource = null)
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

        var start = html.Length;
        Children(html, bodyDoc, 0, false, imageSource);
        if (trackLink is not null)
        {
            // Only the message the person wrote, and only its web addresses: each is swapped for the tracked one.
            var message = html.ToString(start, html.Length - start);
            foreach (var link in WebLinks(bodyDoc))
            {
                message = message.Replace(
                    $"<a href=\"{Encode(link)}\"", $"<a href=\"{Encode(trackLink(link))}\"", StringComparison.Ordinal);
            }

            html.Length = start;
            html.Append(message);
        }

        html.Append("\n</td></tr>\n</table>\n");
        if (unsubscribeUrl is not null)
        {
            html.Append("<p style=\"margin:16px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#55595f;\">")
                .Append("You are receiving this email from ").Append(Encode(senderName ?? "the sender")).Append(". ")
                .Append("<a href=\"").Append(Encode(unsubscribeUrl))
                .Append("\" style=\"color:#55595f;text-decoration:underline;\">Unsubscribe</a></p>\n");
        }

        html.Append("</td></tr>\n</table>\n");
        if (openPixelUrl is not null)
        {
            html.Append("<img src=\"").Append(Encode(openPixelUrl))
                .Append("\" width=\"1\" height=\"1\" alt=\"\" style=\"display:block;width:1px;height:1px;border:0;\">\n");
        }

        html.Append("</body>\n</html>\n");
        return html.ToString();
    }

    /// <summary>The web addresses (http and https, not mail addresses) of the links in a document, each once.</summary>
    public static IReadOnlyList<string> WebLinks(JsonElement bodyDoc)
    {
        var found = new List<string>();
        Collect(bodyDoc, 0);
        return found;

        void Collect(JsonElement node, int depth)
        {
            if (depth > RichTextDocument.MaxDepth + 1 || node.ValueKind != JsonValueKind.Object)
            {
                return;
            }

            if (node.TryGetProperty("marks", out var marks) && marks.ValueKind == JsonValueKind.Array)
            {
                foreach (var mark in marks.EnumerateArray())
                {
                    if (LinkOf(mark) is { } href && RichTextDocument.IsSafeLink(href)
                        && href.StartsWith("http", StringComparison.OrdinalIgnoreCase) && !found.Contains(href))
                    {
                        found.Add(href);
                    }
                }
            }

            if (ButtonOf(node) is { } button && RichTextDocument.IsSafeLink(button.Href)
                && button.Href.StartsWith("http", StringComparison.OrdinalIgnoreCase) && !found.Contains(button.Href))
            {
                found.Add(button.Href);
            }

            if (node.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array)
            {
                foreach (var child in content.EnumerateArray())
                {
                    Collect(child, depth + 1);
                }
            }
        }
    }

    private static string? LinkOf(JsonElement mark) =>
        mark.ValueKind == JsonValueKind.Object && mark.TryGetProperty("type", out var type) && type.GetString() == "link"
        && mark.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
        && attrs.TryGetProperty("href", out var address) && address.ValueKind == JsonValueKind.String
            ? address.GetString()
            : null;

    private static (string Label, string Href)? ButtonOf(JsonElement node) =>
        node.ValueKind == JsonValueKind.Object && node.TryGetProperty("type", out var type) && type.GetString() == RichTextDocument.EmailButton
        && node.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
        && attrs.TryGetProperty("label", out var label) && label.ValueKind == JsonValueKind.String
        && attrs.TryGetProperty("href", out var href) && href.ValueKind == JsonValueKind.String
            ? (label.GetString()!, href.GetString()!)
            : null;

    /// <summary>The alignment of a block, as a style: only the three the editor offers, whatever the document says.</summary>
    private static string Align(JsonElement node) =>
        node.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
        && attrs.TryGetProperty("textAlign", out var value) && value.ValueKind == JsonValueKind.String
        && value.GetString() is { } align && RichTextDocument.Alignments.Contains(align)
            ? $"text-align:{align};"
            : string.Empty;

    private static string Encode(string text) => WebUtility.HtmlEncode(text);

    private static void Children(StringBuilder html, JsonElement node, int depth, bool insideItem, Func<Guid, string?>? images)
    {
        // The validator refuses anything deeper; this is only so that a bad document can never recurse without end.
        if (depth > RichTextDocument.MaxDepth || node.ValueKind != JsonValueKind.Object
            || !node.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.Array)
        {
            return;
        }

        foreach (var child in content.EnumerateArray())
        {
            Node(html, child, depth + 1, insideItem, images);
        }
    }

    private static void Node(StringBuilder html, JsonElement node, int depth, bool insideItem, Func<Guid, string?>? images)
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
                html.Append("<p style=\"").Append(space).Append(Align(node)).Append("\">");
                var before = html.Length;
                Children(html, node, depth, insideItem, images);
                if (html.Length == before)
                {
                    html.Append("&nbsp;"); // an empty line stays a line
                }

                html.Append("</p>");
                break;

            case "heading":
                var level = Math.Clamp(Number(node, "level", 1), 1, 3);
                var size = level == 1 ? "24px" : level == 2 ? "20px" : "17px";
                html.Append("<h").Append(level).Append(" style=\"").Append(BlockSpace).Append("font-size:").Append(size).Append(";line-height:1.3;").Append(Align(node)).Append("\">");
                Children(html, node, depth, insideItem, images);
                html.Append("</h").Append(level).Append('>');
                break;

            case "bulletList":
                html.Append("<ul style=\"").Append(space).Append("padding-left:24px;\">");
                Children(html, node, depth, insideItem, images);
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
                Children(html, node, depth, insideItem, images);
                html.Append("</ol>");
                break;

            case "listItem":
                html.Append("<li style=\"margin:0 0 4px;\">");
                Children(html, node, depth, true, images);
                html.Append("</li>");
                break;

            case "blockquote":
                html.Append("<blockquote style=\"").Append(BlockSpace).Append("padding:0 0 0 12px;border-left:3px solid #c9cbc4;color:#55595f;\">");
                Children(html, node, depth, insideItem, images);
                html.Append("</blockquote>");
                break;

            case "hardBreak":
                html.Append("<br>");
                break;

            case "emailButton" when ButtonOf(node) is { } button && RichTextDocument.IsSafeLink(button.Href):
                // A table, not a styled link alone: mail clients that ignore padding on a link still show a button.
                var align = Align(node) is { Length: > 0 } style ? style["text-align:".Length..^1] : "left";
                html.Append("<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" align=\"").Append(align)
                    .Append("\" style=\"margin:0 0 16px;\"><tr><td bgcolor=\"#1f7a55\" style=\"background:#1f7a55;border-radius:6px;\">")
                    .Append("<a href=\"").Append(Encode(button.Href))
                    .Append("\" target=\"_blank\" rel=\"noopener noreferrer\" style=\"display:inline-block;padding:12px 24px;color:#ffffff;")
                    .Append("font-weight:bold;text-decoration:none;border-radius:6px;\">").Append(Encode(button.Label.Trim()))
                    .Append("</a></td></tr></table>");
                break;

            case "emailImage" when ImageOf(node) is { } image && images?.Invoke(image.Id) is { } source:
                // Centred or right-aligned by the block around it: mail clients honour that where they ignore a style on the picture.
                var imageAlign = Align(node) is { Length: > 0 } alignStyle ? alignStyle : "text-align:left;";
                html.Append("<div style=\"margin:0 0 16px;").Append(imageAlign).Append("line-height:0;\"><img src=\"").Append(Encode(source))
                    .Append("\" alt=\"").Append(Encode(image.Alt)).Append("\" width=\"").Append(image.Width)
                    .Append("\" style=\"display:inline-block;width:").Append(image.Width)
                    .Append("px;max-width:100%;height:auto;border:0;outline:none;text-decoration:none;\"></div>");
                break;

            case "text":
                Text(html, node);
                break;
        }
    }

    /// <summary>The widths of a picture, in pixels, by the sizes the editor offers. The email is 600 wide with its padding.</summary>
    private static int WidthOf(string? size) => size switch { "small" => 160, "large" => 552, _ => 320 };

    private static (Guid Id, string Alt, int Width)? ImageOf(JsonElement node)
    {
        if (!node.TryGetProperty("attrs", out var attrs) || attrs.ValueKind != JsonValueKind.Object
            || !attrs.TryGetProperty("imageId", out var id) || id.ValueKind != JsonValueKind.String
            || !Guid.TryParseExact(id.GetString(), "D", out var imageId))
        {
            return null;
        }

        var alt = attrs.TryGetProperty("alt", out var a) && a.ValueKind == JsonValueKind.String ? a.GetString()! : string.Empty;
        var size = Choice(node, "size", RichTextDocument.ImageSizes);
        return (imageId, alt, WidthOf(size));
    }

    private static int Number(JsonElement node, string name, int fallback) =>
        node.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
        && attrs.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)
            ? number
            : fallback;

    /// <summary>A setting of a mark, only when it is one of the values the editor offers; anything else is not written.</summary>
    private static string? Choice(JsonElement mark, string name, IReadOnlyList<string> allowed) =>
        mark.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
        && attrs.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
        && value.GetString() is { } chosen && allowed.Contains(chosen)
            ? chosen
            : null;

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
                    case "textColor" when Choice(mark, "color", RichTextDocument.TextColors) is { } color:
                        html.Append("<span style=\"color:").Append(color).Append(";\">");
                        closing.Push("</span>");
                        break;
                    case "fontSize" when Choice(mark, "size", RichTextDocument.FontSizes) is { } size:
                        html.Append("<span style=\"font-size:").Append(size == "small" ? "13px" : size == "large" ? "20px" : "28px")
                            .Append(";line-height:1.3;\">");
                        closing.Push("</span>");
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
