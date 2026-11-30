namespace Platform.Content.Features.Posts;

/// <summary>
/// What the content list shows that is not a post. These are list words only: they are not in <c>ContentType</c> or
/// <c>ContentStatus</c>, which mirror the database's checks on posts.
/// </summary>
public static class ContentListKinds
{
    /// <summary>The kind of an email template in the list, and the value of its tab.</summary>
    public const string EmailTemplate = "email_template";

    /// <summary>The status of an email template: it is not drafted, scheduled or published.</summary>
    public const string TemplateStatus = "template";

    /// <summary>The furthest a page may reach into the list, because posts and templates are merged from the top.</summary>
    public const int MaxRows = 10_000;
}
