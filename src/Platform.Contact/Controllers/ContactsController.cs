using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Contact.DTOs;
using Platform.Contact.Interfaces;
using Platform.Contact.Services;
using Platform.Helpers.Constants;

namespace Platform.Contact.Controllers;

/// <summary>The upload form: one CSV file for one product or client.</summary>
public sealed class ContactImportForm
{
    public Guid? WorkspaceId { get; set; }
    public IFormFile? File { get; set; }
}

/// <summary>
/// The customers of each product (company) or client (agency). Reading needs <c>contacts.view</c>; adding, changing, uploading and
/// deleting need <c>contacts.manage</c>.
/// </summary>
[ApiController]
[Route("v1/contacts")]
[Produces("application/json")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class ContactsController(IContactService contacts) : ControllerBase
{
    // The file and the form around it.
    private const long MaxRequestBytes = ContactImport.MaxFileBytes + 64 * 1024;

    [HttpGet]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsView)]
    [ProducesResponseType<ContactListResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] ContactListQuery query, CancellationToken cancellationToken) =>
        Ok(await contacts.ListAsync(query, cancellationToken));

    /// <summary>An example file with the columns an upload needs.</summary>
    [HttpGet("sample")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsManage)]
    [Produces("text/csv")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public IActionResult Sample() => File(Encoding.UTF8.GetBytes(ContactImport.SampleCsv), "text/csv", "contacts-sample.csv");

    [HttpPost("import")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsManage)]
    [RequestSizeLimit(MaxRequestBytes)]
    [Consumes("multipart/form-data")]
    [ProducesResponseType<ContactImportResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Import([FromForm] ContactImportForm form, CancellationToken cancellationToken)
    {
        await using var stream = form.File?.OpenReadStream() ?? Stream.Null;
        return Ok(await contacts.ImportAsync(form.WorkspaceId, stream, form.File?.Length ?? 0, cancellationToken));
    }

    [HttpPost]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsManage)]
    [ProducesResponseType<ContactResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Add([FromBody] SaveContactRequest request, CancellationToken cancellationToken)
    {
        var added = await contacts.AddAsync(request, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, added);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsManage)]
    [ProducesResponseType<ContactResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(Guid id, [FromBody] SaveContactRequest request, CancellationToken cancellationToken) =>
        Ok(await contacts.UpdateAsync(id, request, cancellationToken));

    [HttpDelete("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.ContactsManage)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Delete(Guid id, CancellationToken cancellationToken)
    {
        await contacts.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}
