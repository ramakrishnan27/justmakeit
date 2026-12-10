using Microsoft.AspNetCore.Http;

namespace Platform.Email.DTOs;

/// <summary>The form a picture is uploaded with (<c>multipart/form-data</c>). Everything is checked by the service.</summary>
public sealed class UploadEmailImageForm
{
    /// <summary>The product or client whose emails may use the picture.</summary>
    public Guid? WorkspaceId { get; set; }

    public IFormFile? File { get; set; }
}

/// <summary>The form a library picture is uploaded with (<c>multipart/form-data</c>). Checked by the service.</summary>
public sealed class UploadLibraryImageForm
{
    public IFormFile? File { get; set; }
}
