using System.Text.Json;

namespace Platform.Email.DTOs;

/// <summary>
/// The canvas of an email as its editor saved it. The server keeps it as it is (an object, within
/// <c>EmailLibraryRules.MaxLayoutBytes</c>) and never reads into it.
/// </summary>
public sealed class SaveEmailLayoutRequest
{
    public JsonElement? Layout { get; init; }
}

/// <summary>The layout of a template or campaign, or null for one that was written with the text editor.</summary>
public sealed record EmailLayoutResponse(JsonElement? Layout);
