using System.Text.Json;
using System.Text.Json.Nodes;
using Platform.Helpers.RichText;

namespace Platform.Email.Services;

/// <summary>What a picture of an email is, found from its own first bytes, and which pictures a document refers to. Pure.</summary>
public static class EmailImageRules
{
    /// <summary>The most one picture may hold. The table's CHECK says the same.</summary>
    public const int MaxBytes = 1_048_576;

    private static readonly byte[] Png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    /// <summary>
    /// PNG, JPEG or GIF: what every mail app shows. WebP is left out (some desktop apps cannot), and so is SVG, which can carry script.
    /// Null for anything else, whatever the file is called and whatever the browser said it was.
    /// </summary>
    public static string? Sniff(ReadOnlySpan<byte> data)
    {
        if (data.Length >= Png.Length && data[..Png.Length].SequenceEqual(Png))
        {
            return "image/png";
        }

        if (data.Length >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF)
        {
            return "image/jpeg";
        }

        if (data.Length >= 6 && (data[..6].SequenceEqual("GIF87a"u8) || data[..6].SequenceEqual("GIF89a"u8)))
        {
            return "image/gif";
        }

        return null;
    }

    /// <summary>The ids of the pictures a document holds, each once, in the order they appear. Anything that is not a picture is skipped.</summary>
    public static IReadOnlyList<Guid> References(JsonElement? document)
    {
        var found = new List<Guid>();
        if (document is { } root)
        {
            Collect(root, 0, found);
        }

        return found;
    }

    private static void Collect(JsonElement node, int depth, List<Guid> found)
    {
        if (depth > RichTextDocument.MaxDepth + 1 || node.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        if (node.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String
            && type.GetString() == RichTextDocument.EmailImage
            && node.TryGetProperty("attrs", out var attrs) && attrs.ValueKind == JsonValueKind.Object
            && attrs.TryGetProperty("imageId", out var id) && id.ValueKind == JsonValueKind.String
            && Guid.TryParseExact(id.GetString(), "D", out var imageId) && !found.Contains(imageId))
        {
            found.Add(imageId);
        }

        if (node.TryGetProperty("content", out var content) && content.ValueKind == JsonValueKind.Array)
        {
            foreach (var child in content.EnumerateArray())
            {
                Collect(child, depth + 1, found);
            }
        }
    }

    /// <summary>
    /// The document with each picture's id replaced by the one <paramref name="map"/> gives for it (a copy of a design uses the copies
    /// of its pictures). An id the map does not know is left as it is. The same text when there is nothing to replace.
    /// </summary>
    public static string Remap(string bodyDoc, IReadOnlyDictionary<Guid, Guid> map)
    {
        if (map.Count == 0)
        {
            return bodyDoc;
        }

        var root = JsonNode.Parse(bodyDoc);
        Walk(root, 0);
        return root?.ToJsonString() ?? bodyDoc;

        void Walk(JsonNode? node, int depth)
        {
            if (depth > RichTextDocument.MaxDepth + 1 || node is not JsonObject block)
            {
                return;
            }

            if (block["type"]?.GetValue<string>() == RichTextDocument.EmailImage && block["attrs"] is JsonObject attrs
                && attrs["imageId"] is JsonValue id && id.TryGetValue<string>(out var text)
                && Guid.TryParseExact(text, "D", out var old) && map.TryGetValue(old, out var replacement))
            {
                attrs["imageId"] = replacement.ToString("D");
            }

            if (block["content"] is JsonArray children)
            {
                foreach (var child in children)
                {
                    Walk(child, depth + 1);
                }
            }
        }
    }

    /// <summary>The id of the part of a message a picture is, in the HTML (<c>cid:</c>) and in the MIME structure.</summary>
    public static string ContentId(Guid imageId) => $"{imageId:N}@images.mail";
}
