import { useMemo } from 'react';
import { emailImagesApi } from '@/api/emailImages';
import { useApi } from '@/session/SessionContext';
import type { EmailImageSupport } from './emailImages';

/**
 * How the editor of an email stores a picture: uploaded for the product or client the email belongs to. Until one is chosen the
 * editor says so instead of uploading. The same object while the product or client stays the same.
 */
export function useEmailImageSupport(workspaceId: string, workspaceWord: string): EmailImageSupport {
  const client = useApi();
  const api = useMemo(() => emailImagesApi(client), [client]);
  return useMemo(
    () => ({
      upload: (file: File) => api.upload({ workspaceId, file }),
      blockedReason: workspaceId ? undefined : `Choose a ${workspaceWord} before adding pictures.`,
    }),
    [api, workspaceId, workspaceWord],
  );
}
