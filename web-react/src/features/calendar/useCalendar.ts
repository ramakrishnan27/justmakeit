import { useCallback, useEffect, useState } from 'react';
import type { CampaignCalendar } from '@/api/campaigns';
import type { CalendarData } from '@/api/content';
import { useCampaignsApi } from '@/features/campaigns/hooks';
import { useContentApi } from '@/features/content/hooks';

export type Reading<T> =
  | { status: 'loading'; previous: T | null }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; data: T };

/**
 * Reads whenever `read` changes. `reload` reads again and keeps what is on screen until the answer arrives; an answer to an older
 * request is dropped.
 */
function useReading<T>(read: () => Promise<T>) {
  const [state, setState] = useState<Reading<T>>({ status: 'loading', previous: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState((current) => ({
      status: 'loading',
      previous: current.status === 'ready' ? current.data : current.status === 'loading' ? current.previous : null,
    }));
    read().then(
      (data) => {
        if (active) {
          setState({ status: 'ready', data });
        }
      },
      (error: unknown) => {
        if (active) {
          setState({ status: 'error', error });
        }
      },
    );
    return () => {
      active = false;
    };
  }, [read, attempt]);

  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  return { state, reload };
}

/** What is on screen: the answer, or the one before it while the next is on its way. */
export const shownData = <T>(state: Reading<T>): T | null =>
  state.status === 'ready' ? state.data : state.status === 'loading' ? state.previous : null;

/** The posts from `from` to `to` of one product or client (or all). */
export function useCalendar(from: string, to: string, workspaceId: string) {
  const content = useContentApi();
  const read = useCallback(
    (): Promise<CalendarData> => content.calendar({ from, to, workspaceId: workspaceId || undefined }),
    [content, from, to, workspaceId],
  );
  return useReading(read);
}

const noCampaigns: CampaignCalendar = { items: [], truncated: false, emailEnabled: false };

/** The email campaigns of the same span. Nothing is asked for someone who may not see campaigns. */
export function useCampaignCalendar(from: string, to: string, workspaceId: string, allowed: boolean) {
  const campaigns = useCampaignsApi();
  const read = useCallback(
    (): Promise<CampaignCalendar> =>
      allowed ? campaigns.calendar({ from, to, workspaceId: workspaceId || undefined }) : Promise.resolve(noCampaigns),
    [campaigns, from, to, workspaceId, allowed],
  );
  return useReading(read);
}
