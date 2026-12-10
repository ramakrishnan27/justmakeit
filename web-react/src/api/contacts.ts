// Contacts (/v1/contacts): the types and one function per endpoint. Every request goes through the API client, which is the only
// place that calls fetch.

import type { ApiClient } from '@/api/client';
import { queryString } from '@/api/content';

export interface Contact {
  id: string;
  workspaceId: string;
  name: string;
  /** What the contact does not have is an empty string. */
  email: string;
  mobile: string;
  location: string;
  productName: string;
  clientName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

/** Only the name is required. When editing, the whole contact is sent: what is empty is cleared. */
export interface SaveContactBody {
  /** Required when adding; ignored when editing. */
  workspaceId?: string;
  name: string;
  email: string;
  mobile: string;
  location: string;
  productName: string;
  clientName: string;
  status: string;
  /** The `updatedAt` the page loaded. Required when editing: if someone saved since, the answer is 409 `contact_changed`. */
  expectedUpdatedAt?: string;
}

export interface ContactPage {
  items: Contact[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface ContactImportResult {
  added: number;
  updated: number;
  rejected: number;
  /** Why, for the first of the rejected rows. */
  problems: Array<{ row: number; message: string }>;
}

const contacts = '/v1/contacts';

/** An example CSV file with the columns an upload understands. A plain link: the cookie signs it in. */
export const contactSampleUrl = `${contacts}/sample`;

export function contactsApi(api: ApiClient) {
  return {
    list: (params: { workspaceId: string; status?: string; search?: string; page?: number }) =>
      api.request<ContactPage>(`${contacts}${queryString({ ...params })}`),
    upload: (workspaceId: string, file: File) => {
      const form = new FormData();
      form.append('workspaceId', workspaceId);
      form.append('file', file);
      return api.request<ContactImportResult>(`${contacts}/import`, { method: 'POST', body: form });
    },
    add: (body: SaveContactBody) => api.request<Contact>(contacts, { method: 'POST', body }),
    update: (id: string, body: SaveContactBody) => api.request<Contact>(`${contacts}/${id}`, { method: 'PUT', body }),
    remove: (id: string) => api.request<null>(`${contacts}/${id}`, { method: 'DELETE' }),
  };
}

export type ContactsApi = ReturnType<typeof contactsApi>;
