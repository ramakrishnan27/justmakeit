using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Helpers.Constants;

namespace Platform.Email.Controllers;

/// <summary>
/// The email hosting (SMTP) configurations of each product or client. Everything, reading included, needs
/// <c>emailhosting.manage</c>: these are mail server logins. The password goes in and never comes out.
/// </summary>
[ApiController]
[Route("v1/email/hosting")]
[Produces("application/json")]
public sealed class EmailHostingController(IEmailHostingService hosting) : ControllerBase
{
    [HttpGet]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailHostingManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailHostingListResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> List([FromQuery] Guid? workspaceId, CancellationToken cancellationToken) =>
        Ok(await hosting.ListAsync(workspaceId, cancellationToken));

    [HttpPost]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailHostingManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailHostingResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create([FromBody] SaveEmailHostingRequest request, CancellationToken cancellationToken)
    {
        var created = await hosting.CreateAsync(request, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, created);
    }

    [HttpPut("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailHostingManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<EmailHostingResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Update(Guid id, [FromBody] SaveEmailHostingRequest request, CancellationToken cancellationToken) =>
        Ok(await hosting.UpdateAsync(id, request, cancellationToken));

    /// <summary>Sends a test message to the given address with the saved settings, and says whether the mail server took it.</summary>
    [HttpPost("{id:guid}/test")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailHostingManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType<TestEmailResponse>(StatusCodes.Status200OK)]
    public async Task<IActionResult> Test(Guid id, [FromBody] SendTestEmailRequest request, CancellationToken cancellationToken) =>
        Ok(await hosting.SendTestAsync(id, request, cancellationToken));

    [HttpDelete("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.EmailHostingManage)]
    [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Delete(Guid id, CancellationToken cancellationToken)
    {
        await hosting.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}
