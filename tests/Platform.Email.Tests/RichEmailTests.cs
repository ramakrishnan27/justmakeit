using System.Text.Json;
using Platform.Email.Services;
using Platform.Helpers.RichText;
using Platform.Helpers.Validation;

namespace Platform.Email.Tests;

/// <summary>
/// The email profile of the rich text: colour, size, alignment and a button, for the editor of a template or a campaign. The
/// standard profile (Content Studio) refuses all of it.
/// </summary>
public sealed class RichEmailTests
{
    private static JsonElement Doc(string content)
    {
        using var document = JsonDocument.Parse($$"""{"type":"doc","content":[{{content}}]}""");
        return document.RootElement.Clone();
    }

    private static string[] Problems(string content, bool email = true)
    {
        var errors = new ValidationErrors();
        RichTextDocument.Validate(Doc(content), "bodyDoc", errors, email);
        return errors.Any ? errors.ToDictionary()["bodyDoc"] : [];
    }

    private const string Everything =
        """
        {"type":"heading","attrs":{"level":2,"textAlign":"center"},"content":[{"type":"text","text":"Sale"}]},
        {"type":"paragraph","attrs":{"textAlign":"right"},"content":[
          {"type":"text","text":"Red","marks":[{"type":"textColor","attrs":{"color":"#b91c1c"}},{"type":"fontSize","attrs":{"size":"xlarge"}},{"type":"bold"}]},
          {"type":"text","text":" small","marks":[{"type":"fontSize","attrs":{"size":"small"}}]}]},
        {"type":"paragraph","attrs":{"textAlign":null},"content":[{"type":"text","text":"Plain"}]},
        {"type":"emailButton","attrs":{"label":"Shop now","href":"https://shop.example.com/a?x=1&y=2","textAlign":"center"}}
        """;

    [Fact]
    public void TheEmailProfileAcceptsColourSizeAlignmentAndAButton() => Assert.Empty(Problems(Everything));

    [Fact]
    public void TheStandardProfileRefusesEveryOneOfThem()
    {
        Assert.NotEmpty(Problems("""{"type":"paragraph","attrs":{"textAlign":"center"}}""", email: false));
        Assert.NotEmpty(Problems("""{"type":"heading","attrs":{"level":1,"textAlign":"center"}}""", email: false));
        Assert.NotEmpty(Problems(
            """{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"textColor","attrs":{"color":"#b91c1c"}}]}]}""", email: false));
        Assert.NotEmpty(Problems(
            """{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"fontSize","attrs":{"size":"large"}}]}]}""", email: false));
        Assert.NotEmpty(Problems("""{"type":"emailButton","attrs":{"label":"Go","href":"https://example.com"}}""", email: false));
    }

    [Theory]
    [InlineData("""{"type":"paragraph","attrs":{"textAlign":"justify"}}""")]
    [InlineData("""{"type":"paragraph","attrs":{"textAlign":"center","style":"x"}}""")]
    [InlineData("""{"type":"heading","attrs":{"level":1,"textAlign":"middle"}}""")]
    [InlineData("""{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"textColor","attrs":{"color":"red"}}]}]}""")]
    [InlineData("""{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"textColor","attrs":{"color":"#ff0000"}}]}]}""")]
    [InlineData("""{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"textColor"}]}]}""")]
    [InlineData("""{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"textColor","attrs":{"color":"#b91c1c;background:url(x)"}}]}]}""")]
    [InlineData("""{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"fontSize","attrs":{"size":"48px"}}]}]}""")]
    [InlineData("""{"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"fontSize","attrs":{"size":"large","extra":1}}]}]}""")]
    [InlineData("""{"type":"emailButton"}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"Go"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"href":"https://example.com"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"","href":"https://example.com"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"Go","href":"javascript:alert(1)"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"Go","href":"https://example.com","onclick":"x"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"Go","href":"https://example.com","textAlign":"justify"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"Go\nnow","href":"https://example.com"}}""")]
    [InlineData("""{"type":"emailButton","attrs":{"label":"Go","href":"https://example.com"},"content":[{"type":"text","text":"x"}]}""")]
    [InlineData("""{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"emailButton","attrs":{"label":"Go","href":"https://example.com"}}]}]}""")]
    [InlineData("""{"type":"blockquote","content":[{"type":"emailButton","attrs":{"label":"Go","href":"https://example.com"}}]}""")]
    public void ASettingTheEditorDoesNotOffer_IsRefused(string content) => Assert.NotEmpty(Problems(content));

    [Fact]
    public void ALongButtonLabel_IsRefused() =>
        Assert.NotEmpty(Problems("{\"type\":\"emailButton\",\"attrs\":{\"label\":\"" + new string('a', RichTextDocument.MaxButtonLabel + 1) + "\",\"href\":\"https://example.com\"}}"));

    [Fact]
    public void EveryColourIsASixDigitCode_SoItCanBeWrittenIntoAStyleSafely() =>
        Assert.All(RichTextDocument.TextColors, color => Assert.Matches("^#[0-9a-f]{6}$", color));

    [Fact]
    public void ThePlainTextOfAnEmail_KeepsTheButtonsLabelAndAddress()
    {
        var text = RichTextDocument.ToPlainText(Doc(Everything));

        Assert.Contains("Shop now: https://shop.example.com/a?x=1&y=2", text);
        Assert.StartsWith("Sale", text);
    }

    [Fact]
    public void TheRendererWritesTheAlignmentColourAndSize_ButOnlyThoseTheEditorOffers()
    {
        var html = EmailRenderer.ToHtml("S", "", Doc(Everything));

        Assert.Matches("<h2 [^>]*text-align:center;", html);
        Assert.Matches("<p [^>]*text-align:right;", html);
        Assert.Contains("<span style=\"color:#b91c1c;\">", html);
        Assert.Contains("font-size:28px", html);
        Assert.Contains("font-size:13px", html);
    }

    [Fact]
    public void AColourOrAlignmentFromOutsideTheLists_IsNotWritten()
    {
        var html = EmailRenderer.ToHtml("S", "", Doc(
            """
            {"type":"paragraph","attrs":{"textAlign":"center;background:url(x)"},"content":[
              {"type":"text","text":"Hi","marks":[{"type":"textColor","attrs":{"color":"red;position:fixed"}},{"type":"fontSize","attrs":{"size":"99px"}}]}]}
            """));

        Assert.DoesNotContain("position:fixed", html);
        Assert.DoesNotContain("url(", html);
        Assert.DoesNotContain("99px", html);
        Assert.Contains(">Hi</p>", html);
    }

    [Fact]
    public void AButtonIsATableWithALinkInside_Encoded_AndAlignedAsAsked()
    {
        var html = EmailRenderer.ToHtml("S", "", Doc(
            """{"type":"emailButton","attrs":{"label":"<b>Shop</b> & save","href":"https://shop.example.com/a?x=1&y=\"2","textAlign":"center"}}"""));

        Assert.Contains("align=\"center\"", html);
        Assert.Contains("<a href=\"https://shop.example.com/a?x=1&amp;y=&quot;2\"", html);
        Assert.Contains("&lt;b&gt;Shop&lt;/b&gt; &amp; save</a>", html);
        Assert.DoesNotContain("<b>Shop", html);
        Assert.Contains("rel=\"noopener noreferrer\"", html);
    }

    [Fact]
    public void AButtonWithAnUnsafeAddress_IsLeftOut()
    {
        var html = EmailRenderer.ToHtml("S", "", Doc("""{"type":"emailButton","attrs":{"label":"Go","href":"javascript:alert(1)"}}"""));

        Assert.DoesNotContain("javascript", html);
        Assert.DoesNotContain(">Go<", html);
    }

    [Fact]
    public void AButtonsAddress_IsTrackedLikeAnyLink_AndAMailAddressIsNot()
    {
        var doc = Doc(
            """
            {"type":"emailButton","attrs":{"label":"Shop","href":"https://shop.example.com/a"}},
            {"type":"emailButton","attrs":{"label":"Write","href":"mailto:help@example.com"}}
            """);

        Assert.Equal(["https://shop.example.com/a"], EmailRenderer.WebLinks(doc));

        var html = EmailRenderer.ToHtml("S", "", doc, trackLink: address => "https://mail.example.com/t/c/" + address.Length);

        Assert.DoesNotContain("href=\"https://shop.example.com", html);
        Assert.Contains("href=\"https://mail.example.com/t/c/26\"", html);
        Assert.Contains("href=\"mailto:help@example.com\"", html);
    }
}
