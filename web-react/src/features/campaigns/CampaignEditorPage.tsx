import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { Campaign } from '@/api/campaigns';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { ErrorNotice, Loading } from '@/components/ui/Notice';
import { useWorkspaces } from '@/features/workspaces/useWorkspaces';
import { draftFromCampaign, newCampaignDraft } from '@/lib/campaigns';
import { messageForCampaignLoadError } from '@/lib/messages';
import { workspaceWords } from '@/lib/roles';
import { useHandOver } from '@/lib/uiHooks';
import { useMember } from '@/session/SessionContext';
import { CampaignEditor } from './CampaignEditor';
import { useCampaignsApi, type CampaignHandOver } from './hooks';

type Loaded =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; campaign: Campaign | null; layout: Layout | null; emailEnabled: boolean; version: number };

/**
 * What the editor needs before it can draw: the campaign (when editing, unless the page was handed it after saving or copying),
 * whether Email is enabled, and the products or clients. The editor is started afresh (a new `key`) for a different campaign or a
 * reload of the same one.
 */
export default function CampaignEditorPage({ mode }: { mode: 'new' | 'edit' }) {
  const { organization } = useMember();
  const { id } = useParams();
  const [search] = useSearchParams();
  const api = useCampaignsApi();
  const [handed, forget] = useHandOver<CampaignHandOver>();
  const seeded = mode === 'edit' && handed?.campaign && handed.campaign.id === id ? handed.campaign : null;

  const [state, setState] = useState<Loaded>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const reads = useRef(0);
  const { state: workspaceState, reload: reloadWorkspaces } = useWorkspaces();

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    const campaign = mode === 'new' ? Promise.resolve(null) : attempt === 0 && seeded ? Promise.resolve(seeded) : api.get(id ?? '');
    // The canvas a drawn campaign was made on (null for one written as text, and for a new one).
    const layout: Promise<Layout | null> = mode === 'new' ? Promise.resolve(null) : api.getLayout(id ?? '').then((answer) => answer.layout);
    Promise.all([campaign, layout, api.list({ pageSize: 1 })]).then(
      ([found, drawn, list]) => {
        if (active) {
          reads.current += 1;
          setState({ status: 'ready', campaign: found, layout: drawn, emailEnabled: list.emailEnabled, version: reads.current });
        }
      },
      (error: unknown) => active && setState({ status: 'error', error }),
    );
    return () => {
      active = false;
    };
    // `seeded` is read when the address changes, not watched: it must not load again.
  }, [api, mode, id, attempt]);

  const reload = useCallback(() => {
    forget();
    setAttempt((count) => count + 1);
  }, [forget]);

  const workspaces = workspaceState.status === 'ready' ? workspaceState.workspaces : [];
  const wanted = search.get('workspace');
  const firstWorkspace = (workspaces.find((workspace) => workspace.id === wanted) ?? workspaces[0])?.id;
  // The calendar opens a new campaign for a day: ?date=2030-03-05&time=09:00. Anything else is ignored.
  const date = search.get('date') ?? '';
  const time = search.get('time') ?? '';
  const dated = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

  const initialDraft = useMemo(() => {
    if (state.status !== 'ready') {
      return null;
    }
    if (state.campaign) {
      return draftFromCampaign(state.campaign);
    }
    if (mode !== 'new' || !firstWorkspace) {
      return null;
    }
    return { ...newCampaignDraft(firstWorkspace), ...(dated ? { date, time } : {}) };
  }, [state, mode, firstWorkspace, dated, date, time]);

  if (state.status === 'error') {
    return (
      <ErrorNotice message={messageForCampaignLoadError(state.error, 'The campaign')}>
        <button className="button" type="button" onClick={reload}>
          Try again
        </button>
      </ErrorNotice>
    );
  }
  if (workspaceState.status === 'error') {
    return (
      <ErrorNotice message="Your products or clients could not be loaded.">
        <button className="button" type="button" onClick={reloadWorkspaces}>
          Try again
        </button>
      </ErrorNotice>
    );
  }
  if (workspaceState.status === 'ready' && workspaces.length === 0) {
    return <ErrorNotice message="Your organization has nothing to put a campaign in yet." />;
  }
  if (state.status !== 'ready' || initialDraft === null) {
    return <Loading text="Loading the campaign…" />;
  }

  return (
    <CampaignEditor
      key={`${state.campaign?.id ?? 'new'}:${state.version}`}
      campaign={state.campaign}
      layout={state.layout}
      initialDraft={initialDraft}
      emailEnabled={state.emailEnabled}
      workspaces={workspaces}
      workspaceWord={workspaceWords(organization.businessModel).one}
      initialNotice={handed?.notice ?? null}
      initialReview={handed?.review === true}
      onReload={reload}
    />
  );
}
