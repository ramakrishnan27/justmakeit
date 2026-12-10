using System.Text.Json;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Platform.Email.DTOs;
using Platform.Email.Interfaces;
using Platform.Email.Models;
using Platform.Email.Settings;
using Platform.Helpers.Constants;
using Platform.Helpers.Exceptions;
using Platform.Helpers.Tenancy;
using Platform.Helpers.Validation;

namespace Platform.Email.Services;

/// <summary>
/// The rules of campaigns. Only a draft can be changed or deleted: a scheduled one is taken back to draft first. Writing and
/// scheduling need Email enabled for the organization; reading, unscheduling and deleting do not. Nothing here sends mail: a
/// scheduled campaign is picked up by <see cref="CampaignSender"/>. Names, subjects and bodies are never logged: only ids.
/// </summary>
public sealed class CampaignService(
    ICampaignRepository repository,
    IEmailImageRepository images,
    IEmailLayoutRepository layouts,
    ITenantContext tenant,
    TimeProvider time,
    ISmtpPasswordProtector protector,
    IOptions<EmailOptions> options,
    ILogger<CampaignService> logger) : ICampaignService
{
    /// <summary>The most campaigns one answer of the calendar carries.</summary>
    public const int MaxCalendarItems = 500;

    public async Task<CampaignListResponse> ListAsync(CampaignListQuery query, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        query.Validate().ThrowIfAny();
        if (query.WorkspaceId is { } workspaceId)
        {
            await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, workspaceId, cancellationToken);
        }

        var page = await repository.ListAsync(agencyId, userId, query, cancellationToken);
        var enabled = await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken);
        var items = page.Items
            .Select(row => new CampaignListItemResponse(
                row.Id, row.WorkspaceId, row.Channel, row.Name, row.Subject, row.Excerpt, row.Status, row.ScheduledAt, row.Recipients,
                row.CreatedAt, row.UpdatedAt,
                Send(row)))
            .ToList();

        return new CampaignListResponse(
            items, query.Page, query.PageSize, page.TotalCount, (page.TotalCount + query.PageSize - 1) / query.PageSize,
            page.ChannelCounts, enabled);
    }

    public async Task<CampaignResponse> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        return ToResponse(await RequireCampaignAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<CampaignCalendarResponse> CalendarAsync(CampaignCalendarQuery query, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        query.Validate().ThrowIfAny();
        if (query.WorkspaceId is { } workspaceId)
        {
            await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, workspaceId, cancellationToken);
        }

        // One more than is sent, to know whether anything was left out.
        var rows = await repository.CalendarAsync(
            agencyId, userId, query.WorkspaceId, query.From!.Value, query.To!.Value, MaxCalendarItems + 1, cancellationToken);
        var items = rows
            .Take(MaxCalendarItems)
            .Select(row => new CampaignCalendarItemResponse(
                row.Id, row.WorkspaceId, row.Channel, row.Name, row.Subject, row.Status, row.At, row.Recipients))
            .ToList();

        return new CampaignCalendarResponse(
            items, rows.Count > MaxCalendarItems, await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken));
    }

    public async Task SetPlannedDateAsync(Guid id, CampaignTimeRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsCreate, "write campaigns", cancellationToken);
        await MoveAsync(agencyId, userId, id, request, CampaignValues.Draft, cancellationToken);
    }

    public async Task RescheduleAsync(Guid id, CampaignTimeRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsSchedule, "schedule campaigns", cancellationToken);
        await MoveAsync(agencyId, userId, id, request, CampaignValues.Scheduled, cancellationToken);
    }

    public async Task<CampaignResponse> CreateAsync(SaveCampaignRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsCreate, "write campaigns", cancellationToken);

        var values = Check(request, new ValidationErrors());
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, values.WorkspaceId, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        await EmailImageAccess.RequireReferencedAsync(images, agencyId, userId, values.WorkspaceId, values.BodyDoc, cancellationToken);

        var id = Guid.NewGuid();
        Check(await repository.InsertAsync(agencyId, userId, id, values, cancellationToken));

        logger.LogInformation("User {UserId} added campaign {CampaignId} to workspace {WorkspaceId}", userId, id, values.WorkspaceId);
        return ToResponse(await RequireCampaignAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<CampaignResponse> UpdateAsync(Guid id, SaveCampaignRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsCreate, "write campaigns", cancellationToken);
        var current = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        RequireEditable(current);

        var errors = new ValidationErrors();
        if (request.ExpectedUpdatedAt is null)
        {
            errors.Add("expectedUpdatedAt", "Reload the campaign and try again.");
        }

        var values = Check(request, errors);
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, values.WorkspaceId, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        await EmailImageAccess.RequireReferencedAsync(images, agencyId, userId, values.WorkspaceId, values.BodyDoc, cancellationToken);

        if (current.Status != CampaignValues.Draft)
        {
            // A scheduled or failed campaign keeps its time, its product or client (the email hosting belongs to it) and, when it
            // is scheduled, somebody to send to: the same things scheduling asked for.
            if (values.WorkspaceId != current.WorkspaceId)
            {
                throw new ConflictException(
                    "Take the campaign back to draft to move it to another product or client.", "campaign_workspace_locked");
            }

            if (current.Status == CampaignValues.Scheduled
                && await repository.CountRecipientsAsync(agencyId, userId, values.WorkspaceId, values.Audience, cancellationToken) == 0)
            {
                throw new ConflictException("The audience has nobody to send to.", "no_recipients");
            }
        }

        Check(await repository.UpdateAsync(
            agencyId, userId, id, current.Status, values, request.ExpectedUpdatedAt!.Value, cancellationToken));

        logger.LogInformation("User {UserId} edited campaign {CampaignId}", userId, id);
        return ToResponse(await RequireCampaignAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<CampaignResponse> DuplicateAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsCreate, "write campaigns", cancellationToken);
        var source = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);

        // A copy is a draft with no time chosen.
        var copyId = Guid.NewGuid();
        var values = new CampaignValuesToSave(
            source.WorkspaceId, source.Channel, EmailTemplateRules.CopyName(source.Name, 1), source.Subject, source.PreviewText,
            source.BodyDoc, source.BodyText, source.Audience, ScheduledAt: null);
        Check(await repository.InsertAsync(agencyId, userId, copyId, values, cancellationToken));
        // A drawn campaign keeps its canvas in the copy, so the copy opens in the canvas editor too.
        await layouts.CopyAsync(agencyId, userId, EmailLayoutKind.Campaign, id, copyId, cancellationToken);

        logger.LogInformation("User {UserId} copied campaign {CampaignId} as {CopyId}", userId, id, copyId);
        return ToResponse(await RequireCampaignAsync(agencyId, userId, copyId, cancellationToken));
    }

    public async Task DeleteAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsCreate, "delete campaigns", cancellationToken);
        var current = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        if (current.Status != CampaignValues.Draft
            || !await repository.DeleteDraftAsync(agencyId, userId, id, cancellationToken))
        {
            throw new ConflictException("Only a draft can be deleted. Take the campaign back to draft first.", "campaign_not_deletable");
        }

        logger.LogInformation("User {UserId} deleted campaign {CampaignId}", userId, id);
    }

    public async Task<CampaignResponse> ScheduleAsync(Guid id, ScheduleCampaignRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsSchedule, "schedule campaigns", cancellationToken);
        var current = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        RequireDraft(current);

        var errors = new ValidationErrors();
        CampaignRules.CheckScheduleTime(request.ScheduledAt, time.GetUtcNow(), errors);
        if (request.ExpectedUpdatedAt is null)
        {
            errors.Add("expectedUpdatedAt", "Reload the campaign and try again.");
        }

        if (current.BodyText.Trim().Length == 0)
        {
            errors.Add("bodyDoc", "Write the email before scheduling it.");
        }

        errors.ThrowIfAny();
        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        if (current.Recipients == 0)
        {
            throw new ConflictException("The audience has nobody to send to.", "no_recipients");
        }

        // Better to refuse now than to fail at the hour it was meant to go out.
        if (!protector.IsConfigured || options.Value.PublicBaseUrl.Length == 0)
        {
            throw new ConflictException(
                "This server is not set up to send campaigns yet. Ask the platform administrator.", "sending_not_configured");
        }

        if (!await repository.HasEmailHostingAsync(agencyId, userId, current.WorkspaceId, cancellationToken))
        {
            throw new ConflictException(
                "Add an email hosting configuration for this product or client first, under Platform, Email.", "no_email_hosting");
        }

        Check(await repository.ScheduleAsync(
            agencyId, userId, id, current.WorkspaceId, request.ScheduledAt!.Value, request.ExpectedUpdatedAt!.Value, cancellationToken));

        logger.LogInformation("User {UserId} scheduled campaign {CampaignId}", userId, id);
        return ToResponse(await RequireCampaignAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<CampaignResponse> UnscheduleAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsSchedule, "schedule campaigns", cancellationToken);
        await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        if (!await repository.UnscheduleAsync(agencyId, userId, id, cancellationToken))
        {
            throw new ConflictException("This campaign is not scheduled.", "campaign_not_scheduled");
        }

        logger.LogInformation("User {UserId} took campaign {CampaignId} back to draft", userId, id);
        return ToResponse(await RequireCampaignAsync(agencyId, userId, id, cancellationToken));
    }

    public async Task<string> PreviewAsync(Guid id, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        var row = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        var sources = await EmailImageAccess.PreviewSourcesAsync(images, agencyId, userId, row.BodyDoc, cancellationToken);
        return EmailRenderer.ToHtml(row.Subject, row.PreviewText, Parse(row.BodyDoc), imageSource: sources);
    }

    public async Task<AudienceOptionsResponse> AudienceOptionsAsync(Guid? workspaceId, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        var workspace = RequireWorkspaceId(workspaceId);
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, workspace, cancellationToken);

        var options = await repository.AudienceOptionsAsync(agencyId, userId, workspace, cancellationToken);
        return new AudienceOptionsResponse(
            options.TotalContacts,
            options.Reachable,
            Of(options, "location"),
            Of(options, "product"),
            Of(options, "client"));
    }

    public async Task<AudienceCountResponse> CountAudienceAsync(AudienceCountRequest request, CancellationToken cancellationToken)
    {
        var (agencyId, userId) = await RequireAsync(PermissionKeys.CampaignsView, "see campaigns", cancellationToken);
        var workspace = RequireWorkspaceId(request.WorkspaceId);
        var errors = new ValidationErrors();
        var audience = CampaignRules.Audience(request.Audience, errors);
        errors.ThrowIfAny();
        await CampaignAccess.RequireWorkspaceAsync(repository, agencyId, userId, workspace, cancellationToken);

        return new AudienceCountResponse(await repository.CountRecipientsAsync(
            agencyId, userId, workspace, JsonSerializer.Serialize(audience, CampaignRules.Json), cancellationToken));
    }

    private static List<AudienceValueResponse> Of(AudienceOptions options, string kind) =>
        [.. options.Values.Where(value => value.Kind == kind).Select(value => new AudienceValueResponse(value.Value, value.Contacts))];

    private static Guid RequireWorkspaceId(Guid? workspaceId)
    {
        var errors = new ValidationErrors();
        if (workspaceId is null || workspaceId == Guid.Empty)
        {
            errors.Add("workspaceId", "Choose a product or client.");
        }

        errors.ThrowIfAny();
        return workspaceId!.Value;
    }

    private CampaignValuesToSave Check(SaveCampaignRequest request, ValidationErrors errors)
    {
        var values = CampaignRules.Check(request, time.GetUtcNow(), errors);
        errors.ThrowIfAny();
        if (values!.Channel != CampaignValues.Email)
        {
            throw new ConflictException("Only email campaigns can be written so far.", "channel_not_available");
        }

        return values;
    }

    /// <summary>
    /// A new time for a campaign that is still <paramref name="status"/>. A scheduled one is held to what scheduling asks: somebody
    /// to send to.
    /// </summary>
    private async Task MoveAsync(
        Guid agencyId, Guid userId, Guid id, CampaignTimeRequest request, string status, CancellationToken cancellationToken)
    {
        var errors = new ValidationErrors();
        CampaignRules.CheckScheduleTime(request.ScheduledAt, time.GetUtcNow(), errors);
        errors.ThrowIfAny();

        var current = await RequireCampaignAsync(agencyId, userId, id, cancellationToken);
        if (current.Status != status)
        {
            throw CannotMove(status);
        }

        await RequireEmailEnabledAsync(agencyId, userId, cancellationToken);
        if (status == CampaignValues.Scheduled && current.Recipients == 0)
        {
            throw new ConflictException("The audience has nobody to send to.", "no_recipients");
        }

        if (!await repository.SetTimeAsync(agencyId, userId, id, status, request.ScheduledAt!.Value, cancellationToken))
        {
            throw CannotMove(status);
        }

        logger.LogInformation("User {UserId} changed the time of campaign {CampaignId}", userId, id);
    }

    private static ConflictException CannotMove(string status) =>
        status == CampaignValues.Draft
            ? new ConflictException("Only a draft can be given a new planned date.", "campaign_not_editable")
            : new ConflictException("This campaign is not scheduled.", "campaign_not_scheduled");

    private Task<(Guid AgencyId, Guid UserId)> RequireAsync(string permission, string what, CancellationToken cancellationToken) =>
        CampaignAccess.RequireAsync(tenant, repository, permission, what, cancellationToken);

    private async Task RequireEmailEnabledAsync(Guid agencyId, Guid userId, CancellationToken cancellationToken)
    {
        if (!await repository.IsEmailEnabledAsync(agencyId, userId, cancellationToken))
        {
            throw new ConflictException("Email is not enabled for your organization. Ask the platform administrator.", "platform_not_enabled");
        }
    }

    private async Task<CampaignRow> RequireCampaignAsync(Guid agencyId, Guid userId, Guid id, CancellationToken cancellationToken) =>
        await repository.FindAsync(agencyId, userId, id, cancellationToken) ?? throw NotFound();

    /// <summary>A campaign can be changed until sending starts: a sent or sending one never.</summary>
    private static void RequireEditable(CampaignRow row)
    {
        if (row.Status is not (CampaignValues.Draft or CampaignValues.Scheduled or CampaignValues.Failed))
        {
            throw new ConflictException(
                "A campaign that is being sent or was sent cannot be changed. Duplicate it to send another.", "campaign_not_editable");
        }
    }

    private static void RequireDraft(CampaignRow row)
    {
        if (row.Status != CampaignValues.Draft)
        {
            throw new ConflictException("Only a draft can be changed. Take the campaign back to draft first.", "campaign_not_editable");
        }
    }

    private static void Check(CampaignWriteResult result)
    {
        switch (result)
        {
            case CampaignWriteResult.Saved:
                return;
            case CampaignWriteResult.WorkspaceNotFound:
                throw CampaignAccess.WorkspaceNotFound();
            case CampaignWriteResult.Changed:
                throw new ConflictException(
                    "This campaign was changed after you opened it. Reload it to see the latest version.", "campaign_changed");
            default:
                throw NotFound();
        }
    }

    private static NotFoundException NotFound() => new("That campaign was not found.", "campaign_not_found");

    private static JsonElement Parse(string json)
    {
        using var document = JsonDocument.Parse(json);
        return document.RootElement.Clone();
    }

    private static CampaignResponse ToResponse(CampaignRow row)
    {
        var stored = JsonSerializer.Deserialize<CampaignAudience>(row.Audience, CampaignRules.Json);
        var audience = new CampaignAudience(stored?.Locations ?? [], stored?.ProductNames ?? [], stored?.ClientNames ?? []);
        return new CampaignResponse(
            row.Id, row.WorkspaceId, row.Channel, row.Name, row.Subject, row.PreviewText, Parse(row.BodyDoc), row.BodyText, audience,
            row.Status, row.ScheduledAt, row.Recipients, row.CreatedAt, row.UpdatedAt,
            Send(row));
    }

    private static CampaignSendResponse? Send(CampaignRow row) =>
        Send(row.Status, row.SentCount, row.FailedCount, row.WaitingCount, row.TrackedCount, row.OpenedCount, row.ClickedCount, row.Problem, row.ProblemDetail);

    private static CampaignSendResponse? Send(CampaignListRow row) =>
        Send(row.Status, row.SentCount, row.FailedCount, row.WaitingCount, row.TrackedCount, row.OpenedCount, row.ClickedCount, row.Problem, row.ProblemDetail);

    private static CampaignSendResponse? Send(
        string status, int sent, int failed, int waiting, int tracked, int opened, int clicked, string? problem, string? detail) =>
        status is CampaignValues.Sending or CampaignValues.Sent or CampaignValues.Failed || sent > 0
            ? new CampaignSendResponse(sent, failed, waiting, problem, detail, tracked, opened, clicked)
            : null;
}
