using Microsoft.Extensions.Logging;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>The rules of the customer lists. Uploading does not depend on any channel being enabled. Only ids and counts are logged.</summary>
public sealed class ContactService(
    IContactRepository repository,
    ITenantContext tenant,
    ILogger<ContactService> logger) : IContactService
{
    public async Task<ContactListResponse> ListAsync(ContactListQuery query, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.ContactsView, "see contacts", cancellationToken);
        query.Validate().ThrowIfAny();
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, query.WorkspaceId!.Value, cancellationToken);

        var page = await repository.ListAsync(agencyId, userId, query, cancellationToken);
        var items = page.Items.Select(ToResponse).ToList();

        return new ContactListResponse(
            items, query.Page, query.PageSize, page.TotalCount, (page.TotalCount + query.PageSize - 1) / query.PageSize);
    }

    public async Task<ContactImportResponse> ImportAsync(
        Guid? workspaceId, Stream file, long length, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.ContactsManage, "upload contacts", cancellationToken);

        var errors = new ValidationErrors();
        if (workspaceId is null || workspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        if (length <= 0)
        {
            errors.Add("file", "Choose a CSV file.");
        }
        else if (length > ContactImport.MaxFileBytes)
        {
            errors.Add("file", $"The file must be at most {ContactImport.MaxFileBytes / (1024 * 1024)} MB.");
        }

        errors.ThrowIfAny();
        var workspace = workspaceId!.Value;
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, workspace, cancellationToken);

        var read = await ContactImport.ReadAsync(file, cancellationToken);
        var added = 0;
        var updated = 0;
        if (read.Rows.Count > 0)
        {
            var counts = await repository.ImportAsync(agencyId, userId, workspace, read.Rows, cancellationToken)
                         ?? throw CampaignAccess.WorkspaceNotFound();
            (added, updated) = (counts.Added, counts.Updated);
        }

        logger.LogInformation(
            "User {UserId} uploaded contacts to workspace {WorkspaceId}: {Added} added, {Updated} updated, {Rejected} rejected",
            userId, workspace, added, updated, read.Rejected);
        return new ContactImportResponse(added, updated, read.Rejected, read.Problems);
    }

    public async Task<ContactResponse> AddAsync(SaveContactRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.ContactsManage, "add contacts", cancellationToken);

        var errors = new ValidationErrors();
        if (request.WorkspaceId is null || request.WorkspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        var values = Check(request, errors);
        errors.ThrowIfAny();

        var workspaceId = request.WorkspaceId!.Value;
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, workspaceId, cancellationToken);

        var id = Guid.NewGuid();
        Check(await repository.InsertAsync(agencyId, userId, workspaceId, id, values!, cancellationToken));

        logger.LogInformation("User {UserId} added contact {ContactId} to workspace {WorkspaceId}", userId, id, workspaceId);
        return ToResponse(await RequireContactAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<ContactResponse> UpdateAsync(Guid id, SaveContactRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.ContactsManage, "change contacts", cancellationToken);
        await RequireContactAsync(agencyId, userId, id, cancellationToken);

        var errors = new ValidationErrors();
        var values = Check(request, errors);
        if (request.ExpectedUpdatedAt is null)
        {
            errors.Add("expectedUpdatedAt", "Reload the contact and try again.");
        }

        errors.ThrowIfAny();
        Check(await repository.UpdateAsync(agencyId, userId, id, values!, request.ExpectedUpdatedAt!.Value, cancellationToken));

        logger.LogInformation("User {UserId} edited contact {ContactId}", userId, id);
        return ToResponse(await RequireContactAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task DeleteAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.ContactsManage, "delete contacts", cancellationToken);
        if (!await repository.DeleteAsync(agencyId, userId, id, cancellationToken))
        {
            throw NotFound();
        }

        logger.LogInformation("User {UserId} deleted contact {ContactId}", userId, id);
    }

    // The same checks as a row of an uploaded file, reported under the name of each field.
    private static ContactValues? Check(SaveContactRequest request, ValidationErrors errors) =>
        ContactRules.Check(
            [
                request.Uid, request.Name, request.Email, request.Mobile, request.Location, request.ProductName, request.ClientName,
                request.Status
            ],
            (field, message) => errors.Add(ContactRules.Fields[field].Field, message));

    private static void Check(ContactWriteResult result)
    {
        switch (result)
        {
            case ContactWriteResult.Saved:
                return;
            case ContactWriteResult.WorkspaceNotFound:
                throw CampaignAccess.WorkspaceNotFound();
            case ContactWriteResult.UidTaken:
                throw new ConflictException("There is already a contact with that UID here.", "contact_exists");
            case ContactWriteResult.Changed:
                throw new ConflictException(
                    "This contact was changed after you opened it. Open it again to see the latest version.", "contact_changed");
            default:
                throw NotFound();
        }
    }

    private async Task<ContactRow> RequireContactAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken) =>
        await repository.FindAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();

    private static NotFoundException NotFound() => new("That contact was not found.", "contact_not_found");

    private static ContactResponse ToResponse(ContactRow row) => new(
        row.Id, row.WorkspaceId, row.Uid, row.FullName, row.Email, row.Mobile, row.Location, row.ProductName, row.ClientName,
        row.Status, row.CreatedAt, row.UpdatedAt);

    private Task<(Guid AgencyId, Guid UserId)> RequireAsync(string permission, string what, CancellationToken cancellationToken) =>
        CampaignAccess.RequireAsync(tenant, repository, permission, what, cancellationToken);
}
