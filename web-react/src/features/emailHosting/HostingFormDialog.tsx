import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '@/api/client';
import type { EmailHostingConfig, SmtpSecurity } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { FormError } from '@/components/ui/Notice';
import { PasswordField, TextField } from '@/components/ui/fields';
import { focusField } from '@/features/auth/hooks';
import {
  applyProvider,
  draftFrom,
  emailHostingLimits,
  emailProviders,
  hostingBody,
  needsPassword,
  portAfterSecurityChange,
  providerFor,
  securityOptions,
  validateHosting,
  type EmailProvider,
  type HostingDraft,
} from '@/lib/emailHosting';
import { messageForEmailHostingError } from '@/lib/messages';
import { useApi } from '@/session/SessionContext';

/**
 * Adds a configuration, or changes one. The password is write only: it is empty when a saved one is opened, leaving it empty keeps
 * what is stored, and it has to be typed again when the server, port or user name change. Once something has been typed, only the
 * Cancel and × buttons close the dialog, so a stray tap outside does not lose it.
 */
export function HostingFormDialog({
  workspaceId,
  existing,
  isFirst,
  onSaved,
  onClose,
}: {
  workspaceId: string;
  /** The configuration to change, or null to add one. */
  existing: EmailHostingConfig | null;
  /** The first of a product or client is the default whatever is chosen. */
  isFirst: boolean;
  onSaved: (saved: EmailHostingConfig) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const titleId = useId();
  const errorId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState<HostingDraft>(() => draftFrom(existing));
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A saved configuration opens on its form, with the provider its server belongs to; a new one starts by choosing the provider.
  const [provider, setProvider] = useState<EmailProvider>(() => providerFor(existing?.host ?? ''));
  const [choosing, setChoosing] = useState(existing === null);

  useEffect(() => {
    if (!choosing) {
      focusField(form.current, 'name');
    }
  }, [choosing]);

  function choose(next: EmailProvider) {
    if (next.key !== provider.key) {
      setDraft((current) => applyProvider(current, provider, next));
    }
    setProvider(next);
    setError(null);
    setChoosing(false);
  }

  function set<K extends keyof HostingDraft>(key: K, value: HostingDraft[K]) {
    setTouched(true);
    setError(null);
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function changeSecurity(security: SmtpSecurity) {
    setTouched(true);
    setDraft((current) => ({ ...current, security, port: portAfterSecurityChange(current.port, current.security, security) }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const problem = validateHosting(draft, existing);
    if (problem) {
      setError(problem.message);
      focusField(form.current, problem.field);
      return;
    }

    setBusy(true);
    try {
      const body = hostingBody(draft, workspaceId);
      const saved = existing
        ? await api.request<EmailHostingConfig>(`/v1/email/hosting/${existing.id}`, { method: 'PUT', body })
        : await api.request<EmailHostingConfig>('/v1/email/hosting', { method: 'POST', body });
      onSaved(saved);
    } catch (failure) {
      setError(messageForEmailHostingError(failure));
      setBusy(false);
      if (failure instanceof ApiError) {
        const field = failure.code === 'email_host_exists' ? 'name' : Object.keys(failure.errors ?? {})[0];
        if (field) {
          focusField(form.current, field);
        }
      }
    }
  }

  const passwordNeeded = needsPassword(draft, existing);
  const lockedDefault = isFirst || existing?.isDefault === true;
  const passwordHint = existing === null
    ? 'Stored encrypted. It is never shown again.'
    : passwordNeeded
      ? 'The server, port or user name changed, so enter the password again.'
      : 'Leave empty to keep the saved password.';

  if (choosing) {
    return (
      <Modal titleId={titleId} onClose={onClose}>
        <h2 id={titleId}>Choose your email provider</h2>
        <p className="muted small">Where is the mailbox you send from? This fills in the usual server settings for you.</p>
        <ul className="pick-list" aria-label="Email providers">
          {emailProviders.map((option) => (
            <li key={option.key}>
              <button className="button pick-item provider-item" type="button" onClick={() => choose(option)}>
                <span className="choice-title">{option.name}</span>
                <span className="choice-text">{option.summary}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="confirm-actions">
          <button className="button" type="button" onClick={existing === null ? onClose : () => setChoosing(false)}>
            Cancel
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal titleId={titleId} onClose={onClose} dismissible={!touched && !busy} closeDisabled={busy}>
      <h2 id={titleId}>{existing ? 'Edit email hosting' : 'Add email hosting'}</h2>
      <div className="hosting-provider">
        <p>
          <span className="muted">Provider: </span>
          <strong>{provider.name}</strong>
        </p>
        <button className="button" type="button" disabled={busy} onClick={() => setChoosing(true)}>
          Change provider
        </button>
      </div>
      <p className="muted small">{provider.help}</p>

      <form ref={form} noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          id="hostingName"
          name="name"
          label="Configuration name"
          placeholder="Main mailbox"
          autoComplete="off"
          maxLength={emailHostingLimits.name}
          required
          aria-describedby={errorId}
          value={draft.name}
          onChange={(event) => set('name', event.target.value)}
        />
        <TextField
          id="hostingHost"
          name="host"
          label="SMTP server"
          placeholder={provider.hostPlaceholder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={emailHostingLimits.host}
          required
          aria-describedby={errorId}
          value={draft.host}
          onChange={(event) => set('host', event.target.value)}
        />

        <div className="field-pair">
          <div className="field">
            <label htmlFor="hostingSecurity">Encryption</label>
            <select id="hostingSecurity" name="security" value={draft.security} onChange={(event) => changeSecurity(event.target.value as SmtpSecurity)}>
              {securityOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <TextField
            id="hostingPort"
            name="port"
            label="Port"
            inputMode="numeric"
            autoComplete="off"
            maxLength={5}
            required
            aria-describedby={errorId}
            value={draft.port}
            onChange={(event) => set('port', event.target.value)}
          />
        </div>

        <TextField
          id="hostingUsername"
          name="username"
          label="User name"
          placeholder="Often the email address"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={emailHostingLimits.username}
          required
          aria-describedby={errorId}
          value={draft.username}
          onChange={(event) => set('username', event.target.value)}
        />
        {/* new-password: a browser must not fill the person's own sign-in password into a mail server field. */}
        <PasswordField
          id="hostingPassword"
          name="password"
          label="Password"
          autoComplete="new-password"
          maxLength={emailHostingLimits.password}
          required={passwordNeeded}
          aria-describedby={errorId}
          hint={passwordHint}
          value={draft.password}
          onChange={(event) => set('password', event.target.value)}
        />

        <TextField
          id="hostingFromName"
          name="fromName"
          label="Sender name"
          autoComplete="off"
          maxLength={emailHostingLimits.fromName}
          required
          aria-describedby={errorId}
          value={draft.fromName}
          onChange={(event) => set('fromName', event.target.value)}
        />
        <TextField
          id="hostingFromEmail"
          name="fromEmail"
          label="Sender email"
          type="email"
          autoComplete="off"
          maxLength={emailHostingLimits.email}
          required
          aria-describedby={errorId}
          value={draft.fromEmail}
          onChange={(event) => set('fromEmail', event.target.value)}
        />
        <TextField
          id="hostingReplyTo"
          name="replyTo"
          label="Reply-to email (optional)"
          type="email"
          autoComplete="off"
          maxLength={emailHostingLimits.email}
          aria-describedby={errorId}
          value={draft.replyTo}
          onChange={(event) => set('replyTo', event.target.value)}
        />

        <label className="check-line">
          <input
            type="checkbox"
            name="isDefault"
            checked={lockedDefault || draft.isDefault}
            disabled={lockedDefault}
            onChange={(event) => set('isDefault', event.target.checked)}
          />
          <span>Use as the default for campaigns</span>
        </label>

        <FormError id={errorId} message={error} />
        <div className="confirm-actions">
          <button className="button" type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : existing ? 'Save changes' : 'Add configuration'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
