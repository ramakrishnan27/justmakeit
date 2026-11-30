import { useCallback, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '@/api/client';
import type { Template } from '@/api/content';
import type { EmailTemplate } from '@/api/emailTemplates';
import type { Workspace } from '@/api/types';
import { useCan } from '@/access/hooks';
import { PERMISSIONS } from '@/access/permissions';
import { Icon } from '@/components/icons/Icon';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PageTitle } from '@/components/ui/PageTitle';
import { RichTextEditor } from '@/features/content/richText/RichTextEditor';
import { isDocEmpty, plainText } from '@/features/content/richText/doc';
import { useLeaveGuard } from '@/features/content/useLeaveGuard';
import {
  copyFromContentTemplate,
  draftFromEmailTemplate,
  emailDraftProblems,
  emailDraftsEqual,
  emailTemplateLimits,
  toEmailSaveBody,
  wouldReplace,
  type EmailDraft,
} from '@/lib/emailTemplates';
import { contentFieldProblems, messageForEmailTemplateError } from '@/lib/messages';
import { CopyTemplateDialog } from './CopyTemplateDialog';
import { PreviewDialog } from './PreviewDialog';
import { useEmailTemplatesApi, type HandOver } from './hooks';

/**
 * The email template editor: its name, the subject, the line shown after it in the inbox, and the message in the same rich text editor
 * as posts. It is saved only on a button. Preview saves first when something is unsaved, then shows what the server renders. Read only
 * for a person without emailtemplates.manage, and while Email is not enabled for the organization.
 */
export function EmailTemplateEditor({
  template: initialTemplate,
  initialDraft,
  emailEnabled,
  workspaces,
  workspaceWord,
  senderName,
  initialNotice,
  initialPreview,
  onReload,
}: {
  template: EmailTemplate | null;
  initialDraft: EmailDraft;
  emailEnabled: boolean;
  workspaces: readonly Pick<Workspace, 'id' | 'name'>[];
  workspaceWord: string;
  /** Who the inbox sample says the email is from. */
  senderName: string;
  initialNotice: string | null;
  initialPreview: boolean;
  /** Reads the template again (after a conflict) and starts the page from the latest version. */
  onReload: () => void;
}) {
  const email = useEmailTemplatesApi();
  const navigate = useNavigate();
  const canManage = useCan({ permission: PERMISSIONS.emailTemplatesManage });
  const canReadContent = useCan({ permission: PERMISSIONS.contentStudioView });

  const [template, setTemplate] = useState(initialTemplate);
  const [draft, setDraft] = useState(initialDraft);
  const [saved, setSaved] = useState(initialDraft);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string[]>>({});
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(initialNotice);
  const [previewing, setPreviewing] = useState(initialPreview && initialTemplate !== null);
  const [copying, setCopying] = useState(false);
  const [pendingCopy, setPendingCopy] = useState<Template | null>(null);

  const readOnly = !canManage || !emailEnabled;
  const dirty = !emailDraftsEqual(draft, saved);
  const guard = useLeaveGuard(dirty && !readOnly);

  const update = useCallback((change: Partial<EmailDraft>) => setDraft((current) => ({ ...current, ...change })), []);

  /** Writes the draft and holds what the server holds. Null when it could not. */
  async function persist(): Promise<EmailTemplate | null> {
    setNotice(null);
    setConflict(false);
    const missing = emailDraftProblems(draft);
    if (Object.keys(missing).length > 0) {
      setFields(Object.fromEntries(Object.entries(missing).map(([field, message]) => [field, [message]])));
      setProblem('Fill in what is marked below.');
      return null;
    }

    setBusy(true);
    setProblem(null);
    setFields({});
    try {
      const result = template
        ? await email.update(template.id, toEmailSaveBody(draft, template.updatedAt))
        : await email.create(toEmailSaveBody(draft));
      const canonical = draftFromEmailTemplate(result);
      setTemplate(result);
      setDraft(canonical);
      setSaved(canonical);
      return result;
    } catch (error) {
      setConflict(error instanceof ApiError && error.code === 'email_template_changed');
      setProblem(messageForEmailTemplateError(error));
      setFields(contentFieldProblems(error));
      return null;
    } finally {
      setBusy(false);
    }
  }

  // A new template's address names it from the first save on, so a reload or a copied link finds it.
  function showSaved(result: EmailTemplate, preview: boolean) {
    navigate(`/content-studio/email/${result.id}`, { replace: true, state: { template: result, notice: 'Template saved.', preview } satisfies HandOver });
  }

  async function save() {
    const wasNew = template === null;
    const result = await persist();
    if (!result) {
      return;
    }
    if (wasNew) {
      showSaved(result, false);
    } else {
      setNotice('Template saved.');
    }
  }

  async function preview() {
    if (template && (readOnly || !dirty)) {
      setPreviewing(true);
      return;
    }
    const wasNew = template === null;
    const result = await persist();
    if (!result) {
      return;
    }
    if (wasNew) {
      showSaved(result, true);
    } else {
      setPreviewing(true);
    }
  }

  function copy(source: Template) {
    setDraft((current) => copyFromContentTemplate(current, source));
    setFields({});
    setProblem(null);
    setNotice(`“${source.name}” was copied. Save to keep it.`);
  }

  function picked(source: Template) {
    setCopying(false);
    if (wouldReplace(draft)) {
      setPendingCopy(source);
    } else {
      copy(source);
    }
  }

  const heading = template ? 'Edit Email Template' : 'New Email Template';
  const text = plainText(draft.bodyDoc);
  const inboxLine = draft.previewText.trim().length > 0 ? draft.previewText.trim() : text.slice(0, 120);

  const fieldError = (name: string) =>
    fields[name] ? (
      <p className="form-error" id={`email-${name}-error`} role="alert">
        {fields[name]?.[0]}
      </p>
    ) : null;
  const described = (name: string) => (fields[name] ? `email-${name}-error` : undefined);

  const counter = (value: string, max: number) => (
    <span className="email-count muted small" aria-hidden="true">
      {value.length} / {max}
    </span>
  );

  return (
    <div className="studio-wide editor-page">
      <header className="studio-header">
        <span className="studio-mark" aria-hidden="true">
          <Icon name="mail" />
        </span>
        <div className="studio-heading">
          <PageTitle documentTitle={heading}>{heading}</PageTitle>
          <p className="muted">Write and preview it now. Sending comes later.</p>
        </div>
        <Link className="button" to="/content-studio?type=email_template">
          ← Back to email templates
        </Link>
      </header>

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

      {!canManage ? (
        <div className="notice" role="status">
          <p>Your role can look at this template but not change it.</p>
        </div>
      ) : !emailEnabled ? (
        <div className="notice" role="status">
          <p>Email is not enabled for your organization, so templates cannot be added or changed. Ask the platform administrator.</p>
        </div>
      ) : null}

      <div className="email-grid">
        <fieldset className="editor-fields" disabled={readOnly}>
          <legend className="visually-hidden">The email</legend>
          <section className="panel" aria-labelledby="email-panel">
            <h2 id="email-panel">Email</h2>

            {workspaces.length > 1 ? (
              <div className="field">
                <label htmlFor="email-workspace">{workspaceWord.charAt(0).toUpperCase() + workspaceWord.slice(1)}</label>
                <select
                  id="email-workspace"
                  value={draft.workspaceId}
                  disabled={template !== null}
                  onChange={(event) => update({ workspaceId: event.target.value })}
                >
                  {workspaces.map((workspace) => (
                    <option key={workspace.id} value={workspace.id}>
                      {workspace.name}
                    </option>
                  ))}
                </select>
                {fieldError('workspaceId')}
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="email-name">Template name</label>
              <input
                id="email-name"
                type="text"
                maxLength={emailTemplateLimits.name}
                placeholder="What you call it here"
                value={draft.name}
                aria-describedby={described('name')}
                onChange={(event) => update({ name: event.target.value })}
              />
              {fieldError('name')}
            </div>

            <div className="field">
              <label htmlFor="email-subject">Subject</label>
              <input
                id="email-subject"
                type="text"
                className="title-input"
                maxLength={emailTemplateLimits.subject}
                placeholder="What the inbox shows"
                value={draft.subject}
                aria-describedby={described('subject')}
                onChange={(event) => update({ subject: event.target.value })}
              />
              {counter(draft.subject, emailTemplateLimits.subject)}
              {fieldError('subject')}
            </div>

            <div className="field">
              <label htmlFor="email-preview-text">
                Preview text <span className="muted">(Optional)</span>
              </label>
              <input
                id="email-preview-text"
                type="text"
                maxLength={emailTemplateLimits.previewText}
                value={draft.previewText}
                aria-describedby={described('previewText') ?? 'email-preview-text-hint'}
                onChange={(event) => update({ previewText: event.target.value })}
              />
              {counter(draft.previewText, emailTemplateLimits.previewText)}
              <p className="hint" id="email-preview-text-hint">
                Shown after the subject in many inboxes. Left empty, the start of the message is shown.
              </p>
              {fieldError('previewText')}
            </div>

            <h3 id="email-body-label" className="email-body-label">
              Message
            </h3>
            <RichTextEditor
              value={draft.bodyDoc}
              onChange={(bodyDoc) => update({ bodyDoc })}
              disabled={readOnly}
              labelledBy="email-body-label"
              placeholder="Write your email…"
            />
            {fieldError('bodyDoc')}
          </section>
        </fieldset>

        <div className="email-side">
          {canReadContent && !readOnly ? (
            <section className="panel" aria-labelledby="email-copy">
              <h2 id="email-copy">Start from a saved template</h2>
              <p className="muted small">Copy the title and text of a Content Studio template into this email.</p>
              <button type="button" className="button" onClick={() => setCopying(true)}>
                Copy from a saved template
              </button>
            </section>
          ) : null}

          <section className="panel" aria-labelledby="email-inbox">
            <h2 id="email-inbox">In the inbox</h2>
            <div className="inbox-sample">
              <span className="small">{senderName}</span>
              <span className="inbox-subject">{draft.subject.trim() || <span className="muted">Subject</span>}</span>
              <span className="muted small inbox-line">{isDocEmpty(draft.bodyDoc) && draft.previewText.trim() === '' ? 'Preview text' : inboxLine}</span>
            </div>
          </section>
        </div>
      </div>

      <div className="action-bar" role="group" aria-label="Template actions">
        <button className="button button-primary" type="button" disabled={readOnly || busy} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button className="button" type="button" disabled={busy || (template === null && readOnly)} onClick={() => void preview()}>
          Preview
        </button>
      </div>

      {previewing && template ? <PreviewDialog templateId={template.id} subject={saved.subject} onClose={() => setPreviewing(false)} /> : null}
      {copying ? <CopyTemplateDialog workspaces={workspaces} onPick={picked} onClose={() => setCopying(false)} /> : null}
      {pendingCopy ? (
        <ConfirmDialog
          title="Replace what you have written?"
          confirmLabel="Replace"
          busy={false}
          error={null}
          onCancel={() => setPendingCopy(null)}
          onConfirm={() => {
            copy(pendingCopy);
            setPendingCopy(null);
          }}
        >
          <p>The subject and message will be replaced by those of “{pendingCopy.name}”.</p>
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
