using Microsoft.AspNetCore.Http;
using Platform.Email.Services;

namespace Platform.Email.Controllers;

internal static class FormFiles
{
    /// <summary>
    /// The bytes of an uploaded picture. Reads at most one byte more than the limit, so a file that is too large is refused by the
    /// service without being read whole. No file, or an empty one, is no bytes.
    /// </summary>
    public static async Task<byte[]> ReadPictureAsync(IFormFile? file, CancellationToken cancellationToken)
    {
        if (file is null || file.Length == 0)
        {
            return [];
        }

        await using var stream = file.OpenReadStream();
        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int read;
        while ((read = await stream.ReadAsync(chunk, cancellationToken)) > 0)
        {
            buffer.Write(chunk, 0, read);
            if (buffer.Length > EmailImageRules.MaxBytes)
            {
                break;
            }
        }

        return buffer.ToArray();
    }
}
