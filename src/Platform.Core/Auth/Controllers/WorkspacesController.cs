using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Platform.Auth.DTOs;
using Platform.Auth.Interfaces;
using Platform.Helpers.Constants;

namespace Platform.Auth.Controllers;

/// <summary>The workspaces of the current organization (one per client in an agency), for the web app's workspace switcher.</summary>
[ApiController]
[Route("v1/workspaces")]
[Produces("application/json")]
public sealed class WorkspacesController(IWorkspaceService workspaces) : ControllerBase
{
    /// <summary>Lists the workspaces of the current organization. Needs the workspaces.view permission, which every role holds by default.</summary>
    [HttpGet]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.WorkspacesView)]
    [ProducesResponseType<IReadOnlyList<WorkspaceResponse>>(StatusCodes.Status200OK)]
    public async Task<ActionResult<IReadOnlyList<WorkspaceResponse>>> List(CancellationToken cancellationToken) =>
        Ok(await workspaces.ListAsync(cancellationToken));

    /// <summary>
    /// Creates a workspace in the current organization. Needs the workspaces.create permission, which only
    /// organization admins hold by default, and never in an individual creator's organization, which has the
    /// one workspace made at sign-up.
    /// </summary>
    [HttpPost]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.WorkspacesCreate)]
    [ProducesResponseType<WorkspaceResponse>(StatusCodes.Status201Created)]
    public async Task<IActionResult> Create(CreateWorkspaceRequest request, CancellationToken cancellationToken)
    {
        request.Validate().ThrowIfAny();
        var created = await workspaces.CreateAsync(request, cancellationToken);
        return StatusCode(StatusCodes.Status201Created, created);
    }

    /// <summary>Lists the deleted workspaces of the current organization. Needs the workspaces.delete permission.</summary>
    [HttpGet("deleted")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.WorkspacesDelete)]
    [ProducesResponseType<IReadOnlyList<DeletedWorkspaceResponse>>(StatusCodes.Status200OK)]
    public async Task<ActionResult<IReadOnlyList<DeletedWorkspaceResponse>>> ListDeleted(CancellationToken cancellationToken) =>
        Ok(await workspaces.ListDeletedAsync(cancellationToken));

    /// <summary>What deleting a workspace would touch, for the confirmation question. Needs the workspaces.delete permission.</summary>
    [HttpGet("{id:guid}/deletion")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.WorkspacesDelete)]
    [ProducesResponseType<WorkspaceDeletionPreviewResponse>(StatusCodes.Status200OK)]
    public async Task<ActionResult<WorkspaceDeletionPreviewResponse>> PreviewDeletion(Guid id, CancellationToken cancellationToken) =>
        Ok(await workspaces.PreviewDeletionAsync(id, cancellationToken));

    /// <summary>
    /// Deletes a workspace softly: the data is kept and can be restored; scheduled posts go back to draft. Needs the
    /// workspaces.delete permission, which only organization admins hold by default; never in an individual creator's
    /// organization.
    /// </summary>
    [HttpDelete("{id:guid}")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.WorkspacesDelete)]
    [ProducesResponseType<WorkspaceDeletionResponse>(StatusCodes.Status200OK)]
    public async Task<ActionResult<WorkspaceDeletionResponse>> Delete(Guid id, CancellationToken cancellationToken) =>
        Ok(await workspaces.DeleteAsync(id, cancellationToken));

    /// <summary>Restores a deleted workspace. Needs the workspaces.delete permission.</summary>
    [HttpPost("{id:guid}/restore")]
    [Authorize(Policy = PolicyNames.PermissionPrefix + PermissionKeys.WorkspacesDelete)]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    public async Task<IActionResult> Restore(Guid id, CancellationToken cancellationToken)
    {
        await workspaces.RestoreAsync(id, cancellationToken);
        return NoContent();
    }
}
