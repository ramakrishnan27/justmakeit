import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { campaignPreviewUrl, type Campaign } from '@/api/campaigns';
import { ApiError } from '@/api/client';
import type { EmailTemplate } from '@/api/emailTemplates';
import type { Workspace } from '@/api/types';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { EditorHeader } from '@/components/layout/EditorHeader';
import { CollapsibleCard } from '@/components/ui/CollapsibleCard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { CanvasEmailPanel } from '@/features/emailDesign/CanvasEmailPanel';
import { CanvasEmailNote, EmailModeSwitch } from '@/features/emailDesign/EmailModeSwitch';
import { useCanvasEmail } from '@/features/emailDesign/useCanvasEmail';
import { earliestLocalInput } from '@/features/content/localTime';
import { RichTextEditor } from '@/features/content/richText/RichTextEditor';
import { useEmailImageSupport } from '@/features/content/richText/useEmailImageSupport';
import { isDocEmpty } from '@/features/content/richText/doc';
import { useLeaveGuard } from '@/features/content/useLeaveGuard';
import { useEmailTemplatesApi } from '@/features/emailTemplates/hooks';
import {
  applyEmailTemplate,
  campaignDraftProblems,
  campaignDraftsEqual,
  campaignLimits,
  campaignStatusLabel,
  describeAudience,
  draftFromCampaign,
  everyone,
  isEditableStatus,
  scheduledInstant,
  toCampaignSaveBody,
  type CampaignDraft,
  backToDraftLabel,
  sendCounts,
  engagementText,
  sendProblemText,
} from '@/lib/campaigns';
import { countLabel, formatDate } from '@/lib/format';
import { contentFieldProblems, messageForCampaignError, messageForEmailTemplateLoadError } from '@/lib/messages';
import { AudiencePanel } from './AudiencePanel';
import { TemplatePicker } from './TemplatePicker';
import { useCampaignsApi, type CampaignHandOver } from './hooks';

const steps = ['Campaign Details', 'Select Contacts', 'Schedule', 'Review & Send'] as const;
const sections = ['campaign-details', 'campaign-audience', 'campaign-schedule'] as const;

/**
 * The email campaign page. Details, audience and schedule are on one screen (steps 1 to 3 jump to them) and step 4 is the review.
 * Saved only on a button; "Next: Review" saves first, so what is reviewed is what is stored. Scheduling is its own action; the
 * server sends a scheduled campaign at its time. Read only unless the campaign is a draft, the person holds campaigns.create and
 * Email is enabled.
 */
export function CampaignEditor({
  campaign: initialCampaign,
  layout,
  initialDraft,
  emailEnabled,
  workspaces,
  workspaceWord,
  initialNotice,
  initialReview,
  onReload,
}: {
  campaign: Campaign | null;
  /** The canvas the campaign was drawn on, or null for one written as text (or a new one). */
  layout: Layout | null;
  initialDraft: CampaignDraft;
  emailEnabled: boolean;
  workspaces: readonly Pick<Workspace, 'id' | 'name'>[];
  workspaceWord: string;
  initialNotice: string | null;
  initialReview: boolean;
  onReload: () => void;
}) {
  const api = useCampaignsApi();
  const email = useEmailTemplatesApi();
  const navigate = useNavigate();
  const canCreate = useCan({ permission: PERMISSIONS.campaignsCreate });
  const canSchedule = useCan({ permission: PERMISSIONS.campaignsSchedule });
  const canSeeTemplates = useCan({ permission: PERMISSIONS.emailTemplatesView });
  const canSeeLog = useCan({ permission: PERMISSIONS.contactsView });

  const [campaign, setCampaign] = useState(initialCampaign);
  const [draft, setDraft] = useState(initialDraft);
  const images = useEmailImageSupport(draft.workspaceId, workspaceWord.toLowerCase());
  const design = useCanvasEmail({ layout, upload: images.upload });
  const canvas = design.mode === 'canvas';
  const [saved, setSaved] = useState(initialDraft);
  const [view, setView] = useState<'compose' | 'review'>(initialReview && initialCampaign ? 'review' : 'compose');
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const [problem, setProblem] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [conflict, setConflict] = useState(false);
  const [recipients, setRecipients] = useState<number | null>(initialCampaign?.recipients ?? null);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<EmailTemplate | null>(null);
  const jumpTo = useRef<string | null>(null);

  const isDraft = campaign === null || campaign.status === 'draft';
  // A scheduled or failed campaign can still be edited (its time and its product or client stay); a sending or sent one cannot.
  const editable = campaign === null || isEditableStatus(campaign.status);
  const readOnly = !canCreate || !emailEnabled || !editable;
  const dirty = (canvas && design.changed) || !campaignDraftsEqual(draft, saved);
  const guard = useLeaveGuard(dirty && !readOnly);
  const update = useCallback((change: Partial<CampaignDraft>) => setDraft((current) => ({ ...current, ...change })), []);

  // A step button pressed on the review goes back and then to its section, once it is drawn.
  useEffect(() => {
    if (view === 'compose' && jumpTo.current) {
      document.getElementById(jumpTo.current)?.scrollIntoView?.({ block: 'start' });
      jumpTo.current = null;
    }
  }, [view, step]);

  function fail(error: unknown) {
    setConflict(error instanceof ApiError && error.code === 'campaign_changed');
    setProblem(messageForCampaignError(error));
    setFields(contentFieldProblems(error));
  }

  function clearMessages() {
    setNotice(null);
    setProblem(null);
    setFields({});
    setConflict(false);
  }

  function adopt(result: Campaign) {
    const canonical = draftFromCampaign(result);
    setCampaign(result);
    setDraft(canonical);
    setSaved(canonical);
    setRecipients(result.recipients);
  }

  // A new campaign's address names it from the first save on, so a reload or a copied link finds it.
  function showNew(result: Campaign, review: boolean, message: string) {
    navigate(`/campaigns/${result.id}`, { replace: true, state: { campaign: result, notice: message, review } satisfies CampaignHandOver });
  }

  /** Writes the draft and holds what the server holds. Null when it could not. */
  async function persist(): Promise<Campaign | null> {
    clearMessages();
    const missing = campaignDraftProblems(draft);
    if (Object.keys(missing).length > 0) {
      setFields(Object.fromEntries(Object.entries(missing).map(([field, message]) => [field, [message]])));
      setProblem('Fill in what is marked below.');
      setView('compose');
      return null;
    }
    setBusy(true);
    let result: Campaign | null = null;
    try {
      // A drawn campaign is saved as the picture of its canvas (one picture, uploaded for this product or client).
      let toSave = draft;
      let kept: Layout | null = null;
      if (canvas) {
        const drawing = await design.draw(draft.name);
        if (drawing.status === 'problem') {
          setProblem(drawing.message);
          return null;
        }
        if (drawing.status === 'drawn') {
          toSave = { ...draft, bodyDoc: drawing.bodyDoc };
          kept = drawing.layout;
        }
      }

      result = campaign
        ? await api.update(campaign.id, toCampaignSaveBody(toSave, campaign.updatedAt))
        : await api.create(toCampaignSaveBody(toSave));
      adopt(result);

      if (kept) {
        await api.saveLayout(result.id, kept);
        design.saved(kept);
      }
      return result;
    } catch (error) {
      if (result) {
        setProblem('The design was saved, but its canvas could not be kept for editing. Press Save again.');
      } else {
        fail(error);
      }
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const wasNew = campaign === null;
    const result = await persist();
    if (!result) {
      return;
    }
    if (wasNew) {
      showNew(result, false, 'Campaign saved as a draft.');
    } else {
      setNotice('Campaign saved.');
    }
  }

  async function review() {
    if (campaign && (readOnly || !dirty)) {
      clearMessages();
      setView('review');
      return;
    }
    const wasNew = campaign === null;
    const result = await persist();
    if (!result) {
      return;
    }
    if (wasNew) {
      showNew(result, true, 'Campaign saved as a draft.');
    } else {
      setView('review');
    }
  }

  async function schedule() {
    const at = scheduledInstant(draft);
    clearMessages();
    if (!campaign || at === null) {
      setProblem('Choose the date and time first.');
      return;
    }
    setBusy(true);
    try {
      adopt(await api.schedule(campaign.id, at, campaign.updatedAt));
      setNotice('Campaign scheduled. It will be sent at that time.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  async function unschedule() {
    if (!campaign) {
      return;
    }
    clearMessages();
    setBusy(true);
    try {
      const wasSending = campaign.status === 'sending';
      adopt(await api.unschedule(campaign.id));
      setNotice(wasSending ? 'Sending was stopped. The campaign is a draft again.' : 'The campaign is a draft again.');
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  function copyTemplate(template: EmailTemplate) {
    setDraft((current) => applyEmailTemplate(current, template));
    setTemplateId(template.id);
    setFields({});
  }

  async function pickTemplate(id: string) {
    clearMessages();
    try {
      const template = await email.get(id);
      // Ask before a message that was written is replaced.
      if (isDocEmpty(draft.bodyDoc)) {
        copyTemplate(template);
      } else {
        setPendingTemplate(template);
      }
    } catch (error) {
      setProblem(messageForEmailTemplateLoadError(error, 'The template'));
    }
  }

  function goToStep(index: number) {
    setStep(index);
    if (index === 3) {
      void review();
      return;
    }
    jumpTo.current = sections[index] ?? null;
    if (view === 'compose') {
      document.getElementById(sections[index] ?? '')?.scrollIntoView?.({ block: 'start' });
    } else {
      setView('compose');
    }
  }

  const fieldError = (name: string) =>
    fields[name] ? (
      <p className="form-error" id={`campaign-${name}-error`} role="alert">
        {fields[name]?.[0]}
      </p>
    ) : null;
  const described = (name: string) => (fields[name] ? `campaign-${name}-error` : undefined);
  const workspaceLabel = workspaceWord.charAt(0).toUpperCase() + workspaceWord.slice(1);
  const workspaceName = workspaces.find((workspace) => workspace.id === draft.workspaceId)?.name ?? '';
  const at = scheduledInstant(draft);
  const hasMessage = !isDocEmpty(draft.bodyDoc);
  const current = view === 'review' ? 3 : Math.min(step, 2);
  const canSave = !readOnly && !busy;

  return (
    <div className="studio-wide editor-page">
      <EditorHeader
        back={{ to: '/campaigns', label: 'Campaigns' }}
        context={workspaceName || undefined}
        title={draft.name.trim() || 'Email Campaign'}
        documentTitle="Email Campaign"
        status={campaignStatusLabel(campaign?.status ?? 'draft')}
        state={campaign === null ? 'new' : dirty && !readOnly ? 'dirty' : 'saved'}
        center={view === 'compose' ? <EmailModeSwitch design={design} disabled={readOnly} /> : undefined}
        actionsLabel="Saving the campaign"
        actions={
          <button className="button button-primary" type="button" disabled={!canSave} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save Campaign'}
          </button>
        }
      />

      <nav className="stepper" aria-label="Steps">
        <ol>
          {steps.map((label, index) => (
            <li key={label}>
              <button type="button" className="step" aria-current={current === index ? 'step' : undefined} onClick={() => goToStep(index)}>
                <span className="step-number" aria-hidden="true">
                  {index + 1}
                </span>
                <span>{label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div aria-live="polite">
        {notice ? (
          <div className="notice notice-success" role="status">
            <p>{notice}</p>
            <button className="button button-quiet" type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        ) : null}
        {problem ? (
          <div className="notice notice-error" role="alert">
            <p>{problem}</p>
            {conflict ? (
              <button className="button" type="button" onClick={onReload}>
                Reload the latest version
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {!isDraft ? (
        <div className="notice" role="status">
          <div className="send-summary">
            <p>
              {campaign?.status === 'scheduled' && campaign.scheduledAt
                ? `Scheduled for ${formatDate(campaign.scheduledAt, { withTime: true })}. You can still edit the message and the audience; the time stays. Take it back to draft to change the time.`
                : campaign?.status === 'sending'
                  ? 'This campaign is being sent. Reload the page to see how far it is.'
                  : campaign?.status === 'sent'
                    ? 'This campaign was sent. Duplicate it from the list to send another.'
                    : campaign?.status === 'failed'
                      ? 'This campaign was not sent to everybody. You can edit it. Take it back to draft to schedule it again: whoever received it is not sent it twice.'
                      : 'This campaign cannot be changed.'}
            </p>
            {campaign?.send && sendCounts(campaign.send) ? <p>{sendCounts(campaign.send)}</p> : null}
            {campaign?.send && engagementText(campaign.send) ? <p>{engagementText(campaign.send)}</p> : null}
            {campaign?.send?.problem ? <p>{sendProblemText(campaign.send.problem)}</p> : null}
            {campaign?.send?.detail ? <p className="muted small">The mail server said: {campaign.send.detail}</p> : null}
            {campaign?.send && canSeeLog ? (
              <p>
                <Link to={`/campaigns/${campaign.id}/log`}>View log</Link>
              </p>
            ) : null}
          </div>
          {campaign && backToDraftLabel(campaign.status) && canSchedule ? (
            <button className="button" type="button" disabled={busy} onClick={() => void unschedule()}>
              {backToDraftLabel(campaign.status)}
            </button>
          ) : null}
        </div>
      ) : !canCreate ? (
        <div className="notice" role="status">
          <p>Your role can look at this campaign but not change it.</p>
        </div>
      ) : !emailEnabled ? (
        <div className="notice" role="status">
          <p>Email is not enabled for your organization, so campaigns cannot be written. Ask the platform administrator.</p>
        </div>
      ) : null}

      {view === 'compose' ? (
        <div className={canvas ? 'composer composer-canvas' : 'composer composer-text'}>
          <fieldset className="editor-fields composer-details" id="campaign-details" disabled={readOnly}>
            <legend className="visually-hidden">Campaign details</legend>
            <CollapsibleCard title="Campaign Details" titleId="campaign-details-title" reveal={fields.name || fields.subject ? fields : null}>
              <div className="field">
                <label htmlFor="campaign-name">Campaign Name *</label>
                <input
                  id="campaign-name"
                  type="text"
                  required
                  maxLength={campaignLimits.name}
                  value={draft.name}
                  aria-describedby={described('name')}
                  onChange={(event) => update({ name: event.target.value })}
                />
                {fieldError('name')}
              </div>

              <div className="field">
                <label htmlFor="campaign-subject">
                  Subject Line <span className="muted">(Optional)</span>
                </label>
                <input
                  id="campaign-subject"
                  type="text"
                  placeholder="Left empty, the campaign name is used"
                  maxLength={campaignLimits.subject}
                  value={draft.subject}
                  aria-describedby={described('subject')}
                  onChange={(event) => update({ subject: event.target.value })}
                />
                <span className="email-count muted small" aria-hidden="true">
                  {draft.subject.length} / {campaignLimits.subject}
                </span>
                {fieldError('subject')}
              </div>

              {canSeeTemplates && !canvas ? (
                <>
                  <h3 className="email-body-label">Email Template</h3>
                  <TemplatePicker workspaceId={draft.workspaceId} chosenId={templateId} disabled={readOnly} onPick={(id) => void pickTemplate(id)} />
                </>
              ) : null}
            </CollapsibleCard>
          </fieldset>

          <fieldset className="editor-fields composer-main" disabled={readOnly}>
            <legend className="visually-hidden">The message</legend>
            {canvas ? (
              <>
                <h3 id="campaign-body-label" className="visually-hidden">
                  Email Content
                </h3>
                <CanvasEmailPanel design={design} images={images} />
                {fieldError('bodyDoc')}
              </>
            ) : (
              <section className="panel" aria-labelledby="campaign-body-label">
                <h3 id="campaign-body-label" className="email-body-label">
                  Email Content
                </h3>
                <RichTextEditor
                  value={draft.bodyDoc}
                  onChange={(bodyDoc) => update({ bodyDoc })}
                  disabled={readOnly}
                  labelledBy="campaign-body-label"
                  variant="email"
                  images={images}
                  placeholder="Write your email…"
                />
                {fieldError('bodyDoc')}
              </section>
            )}
          </fieldset>

          <div className="composer-extra">
            <CanvasEmailNote design={design} />
          </div>

          <div className="composer-after">
            <section className="panel" id="campaign-audience" aria-labelledby="campaign-audience-title">
              <h2 id="campaign-audience-title">Select Audience</h2>
              <div className="field">
                <label htmlFor="campaign-workspace-choice">Choose {workspaceLabel}</label>
                <select
                  id="campaign-workspace-choice"
                  value={draft.workspaceId}
                  disabled={readOnly || !isDraft}
                  // Another product or client has other contacts, so what was ticked is cleared.
                  onChange={(event) => {
                    setTemplateId(null);
                    update({ workspaceId: event.target.value, audience: everyone() });
                  }}
                >
                  {workspaces.map((workspace) => (
                    <option key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
                {fieldError('workspaceId')}
              </div>
              <AudiencePanel
                workspaceId={draft.workspaceId}
                audience={draft.audience}
                disabled={readOnly}
                onChange={(audience) => update({ audience })}
                onCount={setRecipients}
              />
              {fieldError('audience')}
            </section>

            <fieldset className="editor-fields" disabled={readOnly || !isDraft}>
              <legend className="visually-hidden">Schedule</legend>
              <section className="panel" id="campaign-schedule" aria-labelledby="campaign-schedule-title">
                <h2 id="campaign-schedule-title">Schedule Campaign</h2>
                <div className="schedule-choice">
                  <label className="audience-row">
                    <input type="radio" name="campaign-when" disabled />
                    <span>Send Immediately</span>
                    <span className="badge badge-muted">Soon</span>
                  </label>
                  <label className="audience-row">
                    <input type="radio" name="campaign-when" checked readOnly />
                    <span>Schedule Later</span>
                  </label>
                </div>
                <div className="schedule-when">
                  <div className="field">
                    <label htmlFor="campaign-date">Date</label>
                    <input
                      id="campaign-date"
                      type="date"
                      min={earliestLocalInput().slice(0, 10)}
                      value={draft.date}
                      aria-describedby={described('scheduledAt')}
                      onChange={(event) => update({ date: event.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="campaign-time">Time</label>
                    <input id="campaign-time" type="time" value={draft.time} onChange={(event) => update({ time: event.target.value })} />
                  </div>
                </div>
                {fieldError('scheduledAt')}
              </section>
            </fieldset>
          </div>
        </div>
      ) : campaign ? (
        <div className="campaign-grid">
          <section className="panel" aria-labelledby="campaign-review-title">
            <h2 id="campaign-review-title">Review</h2>
            <dl className="review-list">
              <dt>Campaign Name</dt>
              <dd>{campaign.name}</dd>
              <dt>Subject Line</dt>
              <dd>{campaign.subject}</dd>
              <dt>{workspaceLabel}</dt>
              <dd>{workspaceName}</dd>
              <dt>Audience</dt>
              <dd>
                {describeAudience(campaign.audience)}
                <br />
                <strong>{countLabel(campaign.recipients, 'recipient')}</strong>
              </dd>
              <dt>Schedule</dt>
              <dd>{at ? formatDate(at, { withTime: true }) : 'No date and time chosen yet'}</dd>
            </dl>
            <p className="notice" role="note">
              At the scheduled time the email is sent to each recipient with the default email hosting of this{' '}
              {workspaceWord.toLowerCase()}, with an unsubscribe link under it.
            </p>
            {isDraft && !hasMessage ? <p className="muted">Write the email before scheduling it.</p> : null}
            {isDraft && campaign.recipients === 0 ? <p className="muted">The audience has nobody to send to.</p> : null}
            {isDraft && !at ? <p className="muted">Choose a date and time before scheduling.</p> : null}
            {isDraft && !canSchedule ? <p className="muted">Your role cannot schedule campaigns. Ask a marketing manager or an admin.</p> : null}
          </section>
          <section className="panel" aria-labelledby="campaign-preview-title">
            <h2 id="campaign-preview-title">Email preview</h2>
            {/* No permissions at all: it can run no script, follow no link and reach nothing. */}
            <iframe
              key={campaign.updatedAt}
              className="email-frame email-frame-desktop"
              title="Email preview"
              sandbox=""
              src={campaignPreviewUrl(campaign.id)}
            />
          </section>
        </div>
      ) : (
        <p className="muted">Save the campaign to review it.</p>
      )}

      <div className="action-bar" role="group" aria-label="Campaign actions">
        {view === 'compose' ? (
          <>
            <Link className="button" to="/campaigns">
              Cancel
            </Link>
            <button
              className="button button-primary"
              type="button"
              disabled={busy || (campaign === null && readOnly)}
              onClick={() => {
                setStep(3);
                void review();
              }}
            >
              Next: Review →
            </button>
            <span className="muted small">{recipients === null ? '' : countLabel(recipients, 'recipient')}</span>
          </>
        ) : (
          <>
            <button
              className="button"
              type="button"
              onClick={() => {
                setStep(0);
                setView('compose');
              }}
            >
              ← Back
            </button>
            {isDraft && canSchedule ? (
              <button
                className="button button-primary"
                type="button"
                disabled={busy || !emailEnabled || !hasMessage || !at || campaign?.recipients === 0 || dirty}
                onClick={() => void schedule()}
              >
                Schedule Campaign
              </button>
            ) : null}
          </>
        )}
      </div>

      {pendingTemplate ? (
        <ConfirmDialog
          title="Replace what you have written?"
          confirmLabel="Replace"
          busy={false}
          error={null}
          onCancel={() => setPendingTemplate(null)}
          onConfirm={() => {
            copyTemplate(pendingTemplate);
            setPendingTemplate(null);
          }}
        >
          <p>The message will be replaced by that of “{pendingTemplate.name}”.</p>
        </ConfirmDialog>
      ) : null}
      {guard.target ? (
        <ConfirmDialog title="Leave without saving?" confirmLabel="Leave" cancelLabel="Keep editing" danger busy={false} error={null} onConfirm={guard.leave} onCancel={guard.stay}>
          <p>You have changes that are not saved. If you leave now they will be lost.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
