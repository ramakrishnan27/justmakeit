import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { EmailHostingConfig, TestEmailResult } from '@/api/types';
import { Modal } from '@/components/ui/Modal';
import { FormError } from '@/components/ui/Notice';
import { TextField } from '@/components/ui/fields';
import { focusField } from '@/features/auth/hooks';
import { emailHostingLimits, looksLikeEmail, securityLabel } from '@/lib/emailHosting';
import { messageForTestEmailError, messageForTestFailure } from '@/lib/messages';
import { useApi } from '@/session/SessionContext';

/**
 * Sends a test email with a saved configuration, to an address the person types. It says whether the mail server took the message,
 * and if not, why, with what the server said. The dialog stays open, so another address can be tried.
 */
export function TestEmailDialog({ config, onClose }: { config: EmailHostingConfig; onClose: () => void }) {
  const api = useApi();
  const titleId = useId();
  const errorId = useId();
  const form = useRef<HTMLFormElement>(null);
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ result: TestEmailResult; to: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    focusField(form.current, 'to');
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setOutcome(null);

    const address = to.trim();
    if (!looksLikeEmail(address)) {
      setError('Enter a valid email address to send the test to.');
      focusField(form.current, 'to');
      return;
    }

    setBusy(true);
    try {
      const result = await api.request<TestEmailResult>(`/v1/email/hosting/${config.id}/test`, { method: 'POST', body: { to: address } });
      setOutcome({ result, to: address });
    } catch (failure) {
      setError(messageForTestEmailError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal titleId={titleId} onClose={onClose} dismissible={!busy} closeDisabled={busy}>
      <h2 id={titleId}>Send a test email</h2>
      <p className="muted small">
        {`Uses “${config.name}”: ${config.host}:${config.port} · ${securityLabel(config.security)}, from ${config.fromName} <${config.fromEmail}>.`}
      </p>

      <form ref={form} noValidate onSubmit={(event) => void submit(event)}>
        <TextField
          id="testTo"
          name="to"
          label="Send to"
          type="email"
          placeholder="you@example.com"
          autoComplete="email"
          maxLength={emailHostingLimits.email}
          required
          aria-describedby={errorId}
          value={to}
          onChange={(event) => {
            setTo(event.target.value);
            setError(null);
          }}
        />

        <FormError id={errorId} message={error} />

        <div className="test-result" role="status">
          {busy ? <p className="muted">Connecting to the mail server…</p> : null}
          {outcome?.result.sent ? (
            <div className="notice notice-success">
              <p>{`Test email sent to ${outcome.to}. The mail server accepted it: check the inbox, and the spam folder.`}</p>
            </div>
          ) : null}
          {outcome !== null && !outcome.result.sent ? (
            <div className="notice notice-error">
              <p>{messageForTestFailure(outcome.result.failure)}</p>
              {outcome.result.serverReply ? <p className="test-reply">{`Details: ${outcome.result.serverReply}`}</p> : null}
            </div>
          ) : null}
        </div>

        <div className="confirm-actions">
          <button className="button" type="button" disabled={busy} onClick={onClose}>
            Close
          </button>
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send test email'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
