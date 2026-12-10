// Pictures inside an email (/v1/email/images): an upload, and the address a picture is shown from in the editor. Every request goes
// through the API client. The address works because the sign-in cookie reaches it (same site); a recipient never loads it, because the
// picture travels inside the email itself.

import type { ApiClient } from '@/api/client';

export interface EmailImage {
  id: string;
  workspaceId: string;
  contentType: string;
  size: number;
}

const base = '/v1/email/images';

/** Where the editor shows a picture from. */
export function emailImageUrl(id: string): string {
  return `${base}/${encodeURIComponent(id)}`;
}

export function emailImagesApi(api: ApiClient) {
  return {
    /** One picture, as the form the server reads. The server decides what the file is from its bytes. */
    upload: ({ workspaceId, file }: { workspaceId: string; file: File }) => {
      const form = new FormData();
      form.append('workspaceId', workspaceId);
      form.append('file', file, file.name);
      return api.request<EmailImage>(base, { method: 'POST', body: form });
    },
  };
}

export type EmailImagesApi = ReturnType<typeof emailImagesApi>;
