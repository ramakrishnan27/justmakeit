import { useCallback, useEffect, useId, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { LibraryDesign } from '@/api/emailLibrary';
import { libraryPreviewUrl } from '@/api/emailLibrary';
import type { EmailTemplateListItem } from '@/api/emailTemplates';
import { emailTemplatePreviewUrl } from '@/api/emailTemplates';
import { Icon } from '@/components/icons/Icon';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { PageTitle } from '@/components/ui/PageTitle';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { draftFromLibraryCopy, draftFromOwnTemplate } from '@/lib/emailLibrary';
import { newEmailDraft, type EmailDraft } from '@/lib/emailTemplates';
import { messageForEmailLibraryError, messageForEmailLibraryLoadError, messageForEmailTemplateLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useMember } from '@/session/SessionContext';
import { PreviewDialog } from './PreviewDialog';
import { useEmailLibraryApi, useEmailTemplatesApi, type HandOver } from './hooks';

type Tab = 'ready' | 'mine';

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; designs: LibraryDesign[]; emailEnabled: boolean };

type Mine = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; items: EmailTemplateListItem[] };

/**
 * The first step of a new email template: a choice of where to start. A ready-made design from the platform's library, one of the
 * organization's own saved templates for the chosen product or client, or a blank email. Choosing copies it: the editor opens with
 * the text, formatting and pictures filled in, and the original is never changed. Nothing is saved here. The chosen draft goes to the
 * editor in the router state, which the editor takes out of the history entry as soon as it has read it.
 * Needs emailtemplates.manage (the route checks it, and so does the server).
 */
export default function TemplateGalleryPage() {
  const { organization } = useMember();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const library = useEmailLibraryApi();
  const email = useEmailTemplatesApi();
  const { state: workspaceState, reload: reloadWorkspaces } = useWorkspaces();
  const word = workspaceWords(organization.businessModel).one;
  const tabsId = useId();

  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>('ready');
  const [workspaceId, setWorkspaceId] = useState<string | null>(search.get('workspace'));
  const [mine, setMine] = useState<Mine>({ status: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<{ url: string; subject: string } | null>(null);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    Promise.all([library.list(), email.list({ pageSize: 1 })]).then(
      ([designs, list]) => active && setState({ status: 'ready', designs, emailEnabled: list.emailEnabled }),
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
  }, [library, email, attempt]);

  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];
  const chosen = (workspaces.find((workspace) => workspace.id === workspaceId) ?? workspaces[0])?.id ?? null;

  useEffect(() => {
    if (tab !== 'mine' || chosen === null) {
      return undefined;
    }
    let active = true;
    setMine({ status: 'loading' });
    email.list({ workspaceId: chosen, pageSize: 100 }).then(
      (page) => active && setMine({ status: 'ready', items: page.items }),
      (error: unknown) => active && setMine({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
  }, [email, tab, chosen]);

  const start = useCallback(
    (draft: EmailDraft) => {
      navigate(`/content-studio/email/new?workspace=${encodeURIComponent(draft.workspaceId)}`, { state: { draft } satisfies HandOver });
    },
    [navigate],
  );

  async function useDesign(design: LibraryDesign) {
    if (chosen === null) {
      return;
    }
    setBusy(design.id);
    setProblem(null);
    try {
      start(draftFromLibraryCopy(chosen, await library.copy(design.id, chosen)));
    } catch (error) {
      setProblem(messageForEmailLibraryError(error));
      setBusy(null);
    }
  }

  async function useOwn(item: EmailTemplateListItem) {
    setBusy(item.id);
    setProblem(null);
    try {
      start(draftFromOwnTemplate(await email.get(item.id)));
    } catch (error) {
      setProblem(messageForEmailTemplateLoadError(error, 'The template'));
      setBusy(null);
    }
  }

  if (workspaceState.status === 'error') {
    return (
      <ErrorNotice message="Your workspaces could not be loaded.">
        <button className="button" type="button" onClick={reloadWorkspaces}>
          Try again
        </button>
      </ErrorNotice>
    );
  }
  if (state.status === 'error') {
    return (
      <ErrorNotice message={messageForEmailLibraryLoadError(state.error)}>
        <button className="button" type="button" onClick={() => setAttempt((count) => count + 1)}>
          Try again
        </button>
      </ErrorNotice>
    );
  }
  if (state.status !== 'ready' || workspaceState.status !== 'ready') {
    return <Loading text="Loading the templates…" />;
  }
  if (chosen === null) {
    return <ErrorNotice message="Your organization has no workspace to put a template in yet." />;
  }

  const label = word.charAt(0).toUpperCase() + word.slice(1);
  const blocked = !state.emailEnabled;

  return (
    <>
      <PageTitle documentTitle="Choose a template">Choose a template</PageTitle>
      <p className="muted">Start from a ready-made design or one of your own, or write the email from scratch. You can change everything afterwards.</p>

      {blocked ? (
        <div className="notice" role="status">
          <p>Email is not enabled for your organization, so templates cannot be added. Ask the platform administrator.</p>
        </div>
      ) : null}

      <div className="design-controls">
        {workspaces.length > 1 ? (
          <div className="field">
            <label htmlFor="design-workspace">{label}</label>
            <select id="design-workspace" value={chosen} onChange={(event) => setWorkspaceId(event.target.value)}>
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="device-toggle" role="group" aria-label="Where to start" id={tabsId}>
          <button type="button" aria-pressed={tab === 'ready'} onClick={() => setTab('ready')}>
            Ready-made
          </button>
          <button type="button" aria-pressed={tab === 'mine'} onClick={() => setTab('mine')}>
            My templates
          </button>
        </div>

        <Link className="button" to="/content-studio?type=email_template">
          ← Back to email templates
        </Link>
      </div>

      {problem ? (
        <p className="form-error" role="alert">
          {problem}
        </p>
      ) : null}

      <ul className="design-grid" aria-label={tab === 'ready' ? 'Ready-made designs' : 'My templates'}>
        <li className="design-card design-card-blank">
          <span className="design-mark" aria-hidden="true">
            <Icon name="edit" />
          </span>
          <h2 className="design-name">Blank email</h2>
          <p className="design-description">Write it from scratch.</p>
          <div className="design-actions">
            <button className="button button-primary" type="button" disabled={blocked || busy !== null} onClick={() => start(newEmailDraft(chosen))}>
              Start from blank
            </button>
          </div>
        </li>

        {tab === 'ready'
          ? state.designs.map((design) => (
              <li className="design-card" key={design.id}>
                <span className="design-mark" aria-hidden="true">
                  <Icon name="mail" />
                </span>
                <h2 className="design-name">{design.name}</h2>
                {design.description.length > 0 ? <p className="design-description">{design.description}</p> : null}
                {design.subject !== design.name ? <p className="design-subject muted small">Subject: {design.subject}</p> : null}
                <div className="design-actions">
                  <button
                    className="button"
                    type="button"
                    aria-label={`Preview ${design.name}`}
                    onClick={() => setPreviewing({ url: libraryPreviewUrl(design.id), subject: design.subject })}
                  >
                    Preview
                  </button>
                  <button
                    className="button button-primary"
                    type="button"
                    aria-label={`Use ${design.name}`}
                    disabled={blocked || busy !== null}
                    onClick={() => void useDesign(design)}
                  >
                    {busy === design.id ? 'Opening…' : 'Use this template'}
                  </button>
                </div>
              </li>
            ))
          : null}

        {tab === 'mine' && mine.status === 'ready'
          ? mine.items.map((item) => (
              <li className="design-card" key={item.id}>
                <span className="design-mark" aria-hidden="true">
                  <Icon name="mail" />
                </span>
                <h2 className="design-name">{item.name}</h2>
                {item.excerpt.length > 0 ? <p className="design-description">{item.excerpt}</p> : null}
                <p className="design-subject muted small">Subject: {item.subject}</p>
                <div className="design-actions">
                  <button
                    className="button"
                    type="button"
                    aria-label={`Preview ${item.name}`}
                    onClick={() => setPreviewing({ url: emailTemplatePreviewUrl(item.id), subject: item.subject })}
                  >
                    Preview
                  </button>
                  <button
                    className="button button-primary"
                    type="button"
                    aria-label={`Use ${item.name}`}
                    disabled={blocked || busy !== null}
                    onClick={() => void useOwn(item)}
                  >
                    {busy === item.id ? 'Opening…' : 'Use this template'}
                  </button>
                </div>
              </li>
            ))
          : null}
      </ul>

      {tab === 'ready' && state.designs.length === 0 ? <p className="muted">No ready-made designs have been added yet. You can start from blank, or from one of your own templates.</p> : null}
      {tab === 'mine' && mine.status === 'loading' ? <Loading /> : null}
      {tab === 'mine' && mine.status === 'error' ? (
        <ErrorNotice message={messageForEmailTemplateLoadError(mine.error)} />
      ) : null}
      {tab === 'mine' && mine.status === 'ready' && mine.items.length === 0 ? <p className="muted">You have no saved email templates for this {word} yet.</p> : null}

      {previewing ? <PreviewDialog src={previewing.url} subject={previewing.subject} onClose={() => setPreviewing(null)} /> : null}
    </>
  );
}
