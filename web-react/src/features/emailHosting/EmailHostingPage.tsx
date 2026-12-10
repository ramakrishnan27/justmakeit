import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { EmailHostingConfig } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { PlatformSetupDialog } from '@/features/platforms/PlatformSetupDialog';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { draftFrom, emailProviders, hostingBody, providerFor, securityLabel } from '@/lib/emailHosting';
import { messageForEmailHostingError, messageForEmailHostingLoadError, messageForWorkspacesLoadError } from '@/lib/messages';
import { allowsSeveralWorkspaces, workspaceWords } from '@/lib/roles';
import { useApi, useMember } from '@/session/SessionContext';
import { HostingFormDialog } from './HostingFormDialog';
import { TestEmailDialog } from './TestEmailDialog';
import { useEmailHosting } from './useEmailHosting';

const emailPlatform = { name: 'Email', iconKey: 'email' };

function HostingCard({
  config,
  canChange,
  canTest,
  busy,
  onTest,
  onEdit,
  onMakeDefault,
  onDelete,
}: {
  config: EmailHostingConfig;
  canChange: boolean;
  canTest: boolean;
  busy: boolean;
  onTest: () => void;
  onEdit: () => void;
  onMakeDefault: () => void;
  onDelete: () => void;
}) {
  const provider = providerFor(config.host);
  return (
    <li className="card hosting">
      <div className="hosting-head">
        <h2 className="hosting-name">{config.name}</h2>
        {config.isDefault ? <Badge tone="paid">Default</Badge> : null}
      </div>
      <dl className="hosting-details">
        {provider.key !== 'custom' ? (
          <div>
            <dt>Provider</dt>
            <dd>{provider.name}</dd>
          </div>
        ) : null}
        <div>
          <dt>Server</dt>
          <dd>{`${config.host}:${config.port} · ${securityLabel(config.security)}`}</dd>
        </div>
        <div>
          <dt>User name</dt>
          <dd>{config.username}</dd>
        </div>
        <div>
          <dt>Sender</dt>
          <dd>{`${config.fromName} <${config.fromEmail}>`}</dd>
        </div>
        {config.replyTo ? (
          <div>
            <dt>Reply-to</dt>
            <dd>{config.replyTo}</dd>
          </div>
        ) : null}
      </dl>
      <div className="hosting-actions">
        <button className="button" type="button" aria-label={`Test ${config.name}`} disabled={!canTest || busy} onClick={onTest}>
          Test
        </button>
        <button className="button" type="button" aria-label={`Edit ${config.name}`} disabled={!canChange || busy} onClick={onEdit}>
          Edit
        </button>
        {!config.isDefault ? (
          <button className="button" type="button" aria-label={`Make ${config.name} the default`} disabled={!canChange || busy} onClick={onMakeDefault}>
            Make default
          </button>
        ) : null}
        <button className="button hosting-delete" type="button" aria-label={`Delete ${config.name}`} disabled={busy} onClick={onDelete}>
          Delete
        </button>
      </div>
    </li>
  );
}

function EmailHosting({ workspaceId }: { workspaceId: string }) {
  const api = useApi();
  const { organization } = useMember();
  const words = workspaceWords(organization.businessModel);
  const several = allowsSeveralWorkspaces(organization.businessModel);
  const workspaces = useWorkspaces();
  const { state, reload, refresh } = useEmailHosting(workspaceId);

  /** `undefined`: no form open. `null`: adding. Otherwise the one being changed. */
  const [editing, setEditing] = useState<EmailHostingConfig | null | undefined>(undefined);
  const [testing, setTesting] = useState<EmailHostingConfig | null>(null);
  const [deleting, setDeleting] = useState<EmailHostingConfig | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [changingDefault, setChangingDefault] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const noticeLine = useRef<HTMLDivElement>(null);

  // The control that was used may be gone, so focus moves to the line that says what happened.
  useEffect(() => {
    if (notice !== null) {
      noticeLine.current?.focus();
    }
  }, [notice]);

  function changed(message: string) {
    setProblem(null);
    setNotice(message);
    refresh();
  }

  async function makeDefault(config: EmailHostingConfig) {
    setChangingDefault(true);
    setNotice(null);
    setProblem(null);
    try {
      const body = hostingBody({ ...draftFrom(config), isDefault: true }, workspaceId);
      await api.request(`/v1/email/hosting/${config.id}`, { method: 'PUT', body });
      changed(`${config.name} is now the default.`);
    } catch (failure) {
      setProblem(messageForEmailHostingError(failure));
    } finally {
      setChangingDefault(false);
    }
  }

  async function remove(config: EmailHostingConfig) {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await api.request(`/v1/email/hosting/${config.id}`, { method: 'DELETE' });
      setDeleting(null);
      changed(`Deleted ${config.name}.`);
    } catch (failure) {
      setDeleteError(messageForEmailHostingError(failure, 'delete'));
    } finally {
      setDeleteBusy(false);
    }
  }

  const workspace = workspaces.state.status === 'ready' ? workspaces.state.workspaces.find((one) => one.id === workspaceId) : undefined;
  const missing = workspaces.state.status === 'ready' && workspace === undefined;
  const list = state.status === 'ready' ? state.list : null;
  const canChange = list !== null && list.emailEnabled;
  const canAdd = canChange && list.passwordStorageReady;
  // Sending reads the saved password, so it needs the same two things as saving one.
  const canTest = canAdd;
  const wordLabel = words.one.charAt(0).toUpperCase() + words.one.slice(1);

  return (
    <>
      <p className="small">
        <Link className="back-link" to="/platforms">
          ← Platforms
        </Link>
      </p>
      <PageTitle documentTitle="Email delivery settings">Email delivery settings</PageTitle>

      {workspaces.state.status === 'loading' ? <Loading /> : null}

      {workspaces.state.status === 'error' ? (
        <ErrorNotice message={messageForWorkspacesLoadError(workspaces.state.error, words.one)}>
          <button className="button" type="button" onClick={workspaces.reload}>
            Try again
          </button>
        </ErrorNotice>
      ) : null}

      {missing ? <ErrorNotice message={`That ${words.one} was not found.`} /> : null}

      {workspace !== undefined ? (
        <>
          <div className="hosting-context">
            <p>
              <span className="muted">{`${wordLabel}: `}</span>
              <strong>{workspace.name}</strong>
            </p>
            {several ? (
              <button className="button" type="button" onClick={() => setSwitching(true)}>
                {`Change ${words.one}`}
              </button>
            ) : null}
          </div>

          <div role="status">
            {notice !== null ? (
              <div className="notice notice-success" ref={noticeLine} tabIndex={-1}>
                <p>{notice}</p>
              </div>
            ) : null}
          </div>
          {problem !== null ? <ErrorNotice message={problem} /> : null}

          <div aria-live="polite">
            {state.status === 'loading' ? <Loading /> : null}

            {state.status === 'error' ? (
              <ErrorNotice message={messageForEmailHostingLoadError(state.error, words.one)}>
                <button className="button" type="button" onClick={reload}>
                  Try again
                </button>
              </ErrorNotice>
            ) : null}

            {list !== null ? (
              <>
                {!list.emailEnabled ? (
                  <div className="notice hosting-warning">
                    <p>Email is not enabled for your organization, so nothing can be added or changed. Ask the platform administrator to enable it.</p>
                  </div>
                ) : null}
                {list.emailEnabled && !list.passwordStorageReady ? (
                  <div className="notice hosting-warning">
                    <p>Passwords cannot be saved yet: the server is not set up for it. Ask the platform administrator.</p>
                  </div>
                ) : null}

                <div className="delivery-options" role="group" aria-label="Delivery method">
                  <section className="card delivery-option" aria-labelledby="deliveryCustom">
                    <div className="hosting-head">
                      <h2 id="deliveryCustom" className="hosting-name">
                        Customer SMTP
                      </h2>
                      <Badge tone="paid">Available</Badge>
                    </div>
                    <p>Connect your own email hosting provider.</p>
                    <ul className="delivery-choice-list" aria-label="Supported providers">
                      {emailProviders.map((provider) => (
                        <li key={provider.key}>{provider.name}</li>
                      ))}
                    </ul>
                    <div className="hosting-actions">
                      <button className="button button-primary button-pill" type="button" disabled={!canAdd} onClick={() => setEditing(null)}>
                        Add configuration
                      </button>
                    </div>
                  </section>
                  <section className="card delivery-option delivery-option-soon" aria-labelledby="deliveryManaged">
                    <div className="hosting-head">
                      <h2 id="deliveryManaged" className="hosting-name">
                        JustMakeIt SMTP
                      </h2>
                      <Badge tone="model">Coming soon</Badge>
                    </div>
                    <p>Managed email delivery provided by JustMakeIt.</p>
                    <ul className="delivery-choice-list" aria-label="What it will offer">
                      <li>Managed sending infrastructure</li>
                      <li>Managed delivery limits</li>
                      <li>Sending reputation management</li>
                    </ul>
                    <div className="hosting-actions">
                      <button className="button" type="button" disabled>
                        Not available yet
                      </button>
                    </div>
                  </section>
                </div>

                {list.items.length === 0 ? (
                  <div className="notice">
                    <p>{`No email hosting yet for ${workspace.name}.${canAdd ? ' Add the SMTP details of your email provider.' : ''}`}</p>
                  </div>
                ) : (
                  <ul className="hosting-list" aria-label="Email hosting configurations">
                    {list.items.map((config) => (
                      <HostingCard
                        key={config.id}
                        config={config}
                        canChange={canChange}
                        canTest={canTest}
                        busy={changingDefault}
                        onTest={() => setTesting(config)}
                        onEdit={() => setEditing(config)}
                        onMakeDefault={() => void makeDefault(config)}
                        onDelete={() => {
                          setDeleteError(null);
                          setDeleting(config);
                        }}
                      />
                    ))}
                  </ul>
                )}
              </>
            ) : null}
          </div>
        </>
      ) : null}

      {editing !== undefined && list !== null ? (
        <HostingFormDialog
          workspaceId={workspaceId}
          existing={editing}
          isFirst={editing === null && list.items.length === 0}
          onSaved={(saved) => {
            const added = editing === null;
            setEditing(undefined);
            changed(added ? `Added ${saved.name}.` : `Saved ${saved.name}.`);
          }}
          onClose={() => setEditing(undefined)}
        />
      ) : null}

      {testing !== null ? <TestEmailDialog config={testing} onClose={() => setTesting(null)} /> : null}

      {deleting !== null ? (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          confirmLabel="Delete configuration"
          danger
          busy={deleteBusy}
          error={deleteError}
          onConfirm={() => void remove(deleting)}
          onCancel={() => setDeleting(null)}
        >
          <p>Its settings and saved password are removed. This cannot be undone.</p>
          {deleting.isDefault && list !== null && list.items.length > 1 ? (
            <p className="confirm-warning">It is the default. The oldest of the others becomes the default.</p>
          ) : null}
        </ConfirmDialog>
      ) : null}

      {switching ? <PlatformSetupDialog platform={emailPlatform} onClose={() => setSwitching(false)} /> : null}
    </>
  );
}

/**
 * The email hosting (SMTP) settings of one product or client: test, add, edit, delete and choose the default. Opened only by someone whose
 * access token carries emailhosting.manage; the server checks it again.
 */
export default function EmailHostingPage() {
  const { workspaceId = '' } = useParams();
  // Starting afresh for another product or client: nothing of the last one stays on screen.
  return <EmailHosting key={workspaceId} workspaceId={workspaceId} />;
}
