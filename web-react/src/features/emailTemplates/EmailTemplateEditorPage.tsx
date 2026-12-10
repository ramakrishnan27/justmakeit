import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { EmailTemplate } from '@/api/emailTemplates';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { draftFromEmailTemplate, newEmailDraft } from '@/lib/emailTemplates';
import { messageForEmailTemplateLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useHandOver } from '@/lib/uiHooks';
import { useMember } from '@/session/SessionContext';
import { EmailTemplateEditor } from './EmailTemplateEditor';
import { useEmailTemplatesApi, type HandOver } from './hooks';

type Loaded = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; template: EmailTemplate | null; layout: Layout | null; emailEnabled: boolean; version: number };

/**
 * What the editor needs before it can draw: the template (when editing, unless the page was handed it after saving or copying),
 * whether Email is enabled for the organization, and the workspaces. The editor is started afresh (a new `key`) for a different
 * template or a reload of the same one.
 */
export default function EmailTemplateEditorPage({ mode }: { mode: 'new' | 'edit' }) {
  const { organization } = useMember();
  const { id } = useParams();
  const [search] = useSearchParams();
  const email = useEmailTemplatesApi();
  const [handed, forget] = useHandOver<HandOver>();
  const seeded = mode === 'edit' && handed?.template && handed.template.id === id ? handed.template : null;

  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reads = useRef(0);
  const { state: workspaceState, reload: reloadWorkspaces } = useWorkspaces();

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    const template = mode === 'new' ? Promise.resolve(null) : attempt === 0 && seeded ? Promise.resolve(seeded) : email.get(id ?? '');
    // The canvas a drawn template was made on (null for one written as text, and for a new one).
    const layout: Promise<Layout | null> = mode === 'new' ? Promise.resolve(null) : email.getLayout(id ?? '').then((answer) => answer.layout);
    Promise.all([template, layout, email.list({ pageSize: 1 })]).then(
      ([found, drawn, list]) => {
        if (active) {
          reads.current += 1;
          setState({ status: 'ready', template: found, layout: drawn, emailEnabled: list.emailEnabled, version: reads.current });
        }
      },
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
    // `seeded` is read when the address changes, not watched: it must not load again.
  }, [email, mode, id, attempt]);

  const reload = useCallback(() => {
    forget();
    setAttempt((count) => count + 1);
  }, [forget]);

  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];
  const wanted = search.get('workspace');
  const firstWorkspace = (workspaces.find((workspace) => workspace.id === wanted) ?? workspaces[0])?.id;

  const initialDraft = useMemo(() => {
    if (state.status !== 'ready') {
      return null;
    }
    if (state.template) {
      return draftFromEmailTemplate(state.template);
    }
    if (mode !== 'new') {
      return null;
    }
    // What the person chose in the gallery (a design, or one of their templates), else an empty email.
    return handed?.draft ?? (firstWorkspace ? newEmailDraft(firstWorkspace) : null);
  }, [state, mode, firstWorkspace, handed]);

  if (state.status === 'error') {
    return (
      <ErrorNotice message={messageForEmailTemplateLoadError(state.error, 'The email template')}>
        <button className="button" type="button" onClick={reload}>
          Try again
        </button>
      </ErrorNotice>
    );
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
  if (workspaceState.status === 'ready' && workspaces.length === 0) {
    return <ErrorNotice message="Your organization has no workspace to put a template in yet." />;
  }
  if (state.status !== 'ready' || initialDraft === null) {
    return <Loading text="Loading the editor…" />;
  }

  return (
    <EmailTemplateEditor
      key={`${state.template?.id ?? 'new'}:${state.version}`}
      template={state.template}
      layout={state.layout}
      initialDraft={initialDraft}
      emailEnabled={state.emailEnabled}
      workspaces={workspaces}
      workspaceWord={workspaceWords(organization.businessModel).one}
      senderName={organization.name}
      initialNotice={handed?.notice ?? null}
      initialPreview={handed?.preview === true}
      onReload={reload}
    />
  );
}
