// Email templates (/v1/email/templates): the types and one function per endpoint. Every request goes through the API client, which
// is the only place that calls fetch. The preview is not fetched: it is an inert HTML page of its own, shown in a sandboxed frame.

import type { ApiClient } from '@/api/client';
import { queryString, type RichDoc } from '@/api/content';
import type { Layout } from '@/features/admin/designStudio/sdk';

export interface EmailTemplate {
  id: string;
  workspaceId: string;
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc;
  bodyText: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmailTemplateListItem {
  id: string;
  workspaceId: string;
  name: string;
  subject: string;
  previewText: string;
  /** The start of the text of the email. */
  excerpt: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmailTemplatePage {
  items: EmailTemplateListItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  /** Whether the Site admin enabled Email for the organization: adding and changing need it. */
  emailEnabled: boolean;
}

export interface SaveEmailTemplateBody {
  /** Required when adding; ignored when editing. */
  workspaceId?: string;
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc | null;
  /** The `updatedAt` the page loaded. Required when editing: if someone saved since, the answer is 409 `email_template_changed`. */
  expectedUpdatedAt?: string;
}

const base = '/v1/email/templates';

/** The address of the saved template as the HTML of the email. Cookie sign-in, same origin. */
export function emailTemplatePreviewUrl(id: string): string {
  return `${base}/${encodeURIComponent(id)}/preview`;
}

export function emailTemplatesApi(api: ApiClient) {
  return {
    list: (params: { workspaceId?: string; page?: number; pageSize?: number } = {}) =>
      api.request<EmailTemplatePage>(`${base}${queryString({ ...params })}`),
    get: (id: string) => api.request<EmailTemplate>(`${base}/${id}`),
    create: (body: SaveEmailTemplateBody) => api.request<EmailTemplate>(base, { method: 'POST', body }),
    update: (id: string, body: SaveEmailTemplateBody) => api.request<EmailTemplate>(`${base}/${id}`, { method: 'PUT', body }),
    duplicate: (id: string) => api.request<EmailTemplate>(`${base}/${id}/duplicate`, { method: 'POST' }),
    getLayout: (id: string) => api.request<EmailLayoutAnswer>(`${base}/${encodeURIComponent(id)}/layout`),
    saveLayout: (id: string, layout: Layout) =>
      api.request<null>(`${base}/${encodeURIComponent(id)}/layout`, { method: 'PUT', body: { layout } }),
    remove: (id: string) => api.request<null>(`${base}/${id}`, { method: 'DELETE' }),
  };
}

export type EmailTemplatesApi = ReturnType<typeof emailTemplatesApi>;

/** The canvas of an email drawn with the canvas editor, or null for one written as text. */
export interface EmailLayoutAnswer {
  layout: Layout | null;
}
