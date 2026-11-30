import { useCallback, useEffect, useState } from 'react';
import type { EmailHostingList } from '@/api/types';
import { useApi } from '@/session/SessionContext';

export type EmailHostingState = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: EmailHostingList };

/**
 * The email hosting configurations of one product or client. `reload` shows the loading line and reads them again (to retry);
 * `refresh` reads them again and keeps what is on screen until the answer arrives (after a change).
 */
export function useEmailHosting(workspaceId: string) {
  const api = useApi();
  const [state, setState] = useState<EmailHostingState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api.request<EmailHostingList>(`/v1/email/hosting?workspaceId=${encodeURIComponent(workspaceId)}`).then(
      (list) => {
        if (active) {
          setState({ status: 'ready', list });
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
  }, [api, workspaceId, attempt]);

  const reload = useCallback(() => {
    setState({ status: 'loading' });
    setAttempt((count) => count + 1);
  }, []);

  const refresh = useCallback(() => setAttempt((count) => count + 1), []);

  return { state, reload, refresh };
}
