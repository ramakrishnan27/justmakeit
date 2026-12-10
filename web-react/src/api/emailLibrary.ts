// The platform's library of ready-made email designs. Two clients, one per kind of person: a member who starts a new template from a
// design (/v1/email/library), and the Site admin who builds the designs (/v1/site/email-library). Every request goes through the API
// client, which is the only place that calls fetch. Previews are not fetched: each is an inert HTML page of its own, shown in a
// sandboxed frame.

import type { ApiClient } from '@/api/client';
import type { RichDoc } from '@/api/content';
import type { Layout } from '@/features/admin/designStudio/sdk';

/** A published design on a member's gallery card. */
export interface LibraryDesign {
  id: string;
  name: string;
  description: string;
  subject: string;
  previewText: string;
  updatedAt: string;
}

/** A design as the start of a new template: its pictures were copied into the product or client, so the document is the member's own. */
export interface LibraryCopy {
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc;
}

/** A design in the Site admin's list. */
export interface SiteLibraryListItem {
  id: string;
  name: string;
  description: string;
  subject: string;
  previewText: string;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SiteLibraryTemplate extends SiteLibraryListItem {
  bodyDoc: RichDoc;
  bodyText: string;
}

export interface SaveLibraryBody {
  name: string;
  description: string;
  /** Left out for a design drawn on the canvas: the server gives it the design's name. */
  subject?: string;
  previewText?: string;
  bodyDoc: RichDoc | null;
  /** When adding: whether members see it at once. Left out, it is published. */
  isPublished?: boolean;
  /** The `updatedAt` the page loaded. Required when editing: if someone saved since, the answer is 409 `library_template_changed`. */
  expectedUpdatedAt?: string;
}

/** The canvas of a design as the studio saved it, or null for a design that was never drawn there. */
export interface LibraryLayoutAnswer {
  layout: Layout | null;
}

export interface LibraryPictureUpload {
  id: string;
  contentType: string;
  size: number;
}

const member = '/v1/email/library';
const site = '/v1/site/email-library';

/** The design as the email it would be, for the sandboxed frame of a member. */
export function libraryPreviewUrl(id: string): string {
  return `${member}/${encodeURIComponent(id)}/preview`;
}

/** The same for the Site admin, who may preview a hidden design too. */
export function siteLibraryPreviewUrl(id: string): string {
  return `${site}/${encodeURIComponent(id)}/preview`;
}

/** Where the Site admin's editor shows a library picture from (the sign-in cookie of the Site admin reaches it). */
export function siteLibraryImageUrl(id: string): string {
  return `${site}/images/${encodeURIComponent(id)}`;
}

export function emailLibraryApi(api: ApiClient) {
  return {
    list: () => api.request<LibraryDesign[]>(member),
    /** Copies the design's pictures into the product or client and answers the design as a draft. Saves no template. */
    copy: (id: string, workspaceId: string) =>
      api.request<LibraryCopy>(`${member}/${encodeURIComponent(id)}/copy`, { method: 'POST', body: { workspaceId } }),
  };
}

export type EmailLibraryApi = ReturnType<typeof emailLibraryApi>;

export function siteEmailLibraryApi(api: ApiClient) {
  return {
    list: () => api.request<SiteLibraryListItem[]>(site),
    get: (id: string) => api.request<SiteLibraryTemplate>(`${site}/${encodeURIComponent(id)}`),
    create: (body: SaveLibraryBody) => api.request<SiteLibraryTemplate>(site, { method: 'POST', body }),
    update: (id: string, body: SaveLibraryBody) => api.request<SiteLibraryTemplate>(`${site}/${encodeURIComponent(id)}`, { method: 'PUT', body }),
    setPublished: (id: string, isPublished: boolean) =>
      api.request<null>(`${site}/${encodeURIComponent(id)}/published`, { method: 'PUT', body: { isPublished } }),
    remove: (id: string) => api.request<null>(`${site}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** The canvas of a design, to open it again. */
    getLayout: (id: string) => api.request<LibraryLayoutAnswer>(`${site}/${encodeURIComponent(id)}/layout`),
    saveLayout: (id: string, layout: Layout) =>
      api.request<null>(`${site}/${encodeURIComponent(id)}/layout`, { method: 'PUT', body: { layout } }),
    /** One picture, as the form the server reads. The server decides what the file is from its bytes. */
    uploadImage: (file: File) => {
      const form = new FormData();
      form.append('file', file, file.name);
      return api.request<LibraryPictureUpload>(`${site}/images`, { method: 'POST', body: form });
    },
  };
}

export type SiteEmailLibraryApi = ReturnType<typeof siteEmailLibraryApi>;
