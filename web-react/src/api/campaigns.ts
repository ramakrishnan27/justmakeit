// Campaigns and contacts (/v1/campaigns, /v1/contacts): the types and one function per endpoint. Every request goes through the API
// client, which is the only place that calls fetch. The preview is not fetched: it is an inert HTML page of its own, shown in a
// sandboxed frame, as the email template preview is.

import type { ApiClient } from '@/api/client';
import { queryString, type RichDoc } from '@/api/content';

export type CampaignChannel = 'email' | 'sms' | 'whatsapp' | 'telegram';

export interface CampaignAudience {
  /** Empty lists do not narrow: every active contact of the product or client. */
  locations: string[];
  productNames: string[];
  clientNames: string[];
}

/** What sending a campaign has done so far. */
export interface CampaignSend {
  sent: number;
  failed: number;
  waiting: number;
  /** Why it stopped, as a code (`SendProblems` on the server). Null while all is well. */
  problem: string | null;
  /** What the mail server said, when it said something. */
  detail: string | null;
}

export interface Campaign {
  id: string;
  workspaceId: string;
  channel: CampaignChannel;
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc;
  bodyText: string;
  audience: CampaignAudience;
  status: string;
  scheduledAt: string | null;
  /** How many email addresses the audience reaches now. */
  recipients: number;
  createdAt: string;
  updatedAt: string;
  /** Missing or null until something has been sent or tried. */
  send?: CampaignSend | null;
}

/** One campaign on the content calendar: `at` is when it is scheduled, or planned while it is a draft. */
export interface CampaignCalendarItem {
  id: string;
  workspaceId: string;
  channel: CampaignChannel;
  name: string;
  subject: string;
  status: string;
  at: string;
  recipients: number;
}

export interface CampaignCalendar {
  items: CampaignCalendarItem[];
  truncated: boolean;
  emailEnabled: boolean;
}

export type CampaignListItem = Pick<
  Campaign,
  'id' | 'workspaceId' | 'channel' | 'name' | 'subject' | 'status' | 'scheduledAt' | 'recipients' | 'createdAt' | 'updatedAt' | 'send'
> & { excerpt: string };

export interface CampaignPage {
  items: CampaignListItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  /** Per kind of campaign, and `all`, whatever kind is chosen. */
  channelCounts: Record<string, number>;
  emailEnabled: boolean;
}

export interface CampaignListParams {
  workspaceId?: string;
  channel?: string;
  status?: string;
  search?: string;
  from?: string;
  page?: number;
  pageSize?: number;
}

export interface SaveCampaignBody {
  workspaceId: string;
  channel: CampaignChannel;
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc | null;
  audience: CampaignAudience;
  /** The time chosen so far. Saving does not schedule. */
  scheduledAt: string | null;
  /** The `updatedAt` the page loaded. Required when editing: if someone saved since, the answer is 409 `campaign_changed`. */
  expectedUpdatedAt?: string;
}

export interface AudienceValue {
  value: string;
  contacts: number;
}

export interface AudienceOptions {
  totalContacts: number;
  reachable: number;
  locations: AudienceValue[];
  productNames: AudienceValue[];
  clientNames: AudienceValue[];
}

export interface Contact {
  id: string;
  workspaceId: string;
  uid: string;
  name: string;
  email: string;
  mobile: string;
  location: string;
  productName: string;
  clientName: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface SaveContactBody {
  /** Required when adding; ignored when editing. */
  workspaceId?: string;
  uid: string;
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

const campaigns = '/v1/campaigns';
const contacts = '/v1/contacts';

/** An example CSV file with the columns an upload needs. A plain link: the cookie signs it in. */
export const contactSampleUrl = `${contacts}/sample`;

/** The address of the saved campaign as the HTML of the email. */
export function campaignPreviewUrl(id: string): string {
  return `${campaigns}/${encodeURIComponent(id)}/preview`;
}

export function campaignsApi(api: ApiClient) {
  return {
    list: (params: CampaignListParams = {}) => api.request<CampaignPage>(`${campaigns}${queryString({ ...params })}`),
    get: (id: string) => api.request<Campaign>(`${campaigns}/${id}`),
    calendar: (params: { from: string; to: string; workspaceId?: string }) =>
      api.request<CampaignCalendar>(`${campaigns}/calendar${queryString({ ...params })}`),
    /** A draft's planned time. It does not schedule it. */
    setPlannedDate: (id: string, scheduledAt: string) =>
      api.request<null>(`${campaigns}/${id}/planned-date`, { method: 'PUT', body: { scheduledAt } }),
    /** Another time for a campaign that is already scheduled. */
    reschedule: (id: string, scheduledAt: string) =>
      api.request<null>(`${campaigns}/${id}/scheduled-time`, { method: 'PUT', body: { scheduledAt } }),
    create: (body: SaveCampaignBody) => api.request<Campaign>(campaigns, { method: 'POST', body }),
    update: (id: string, body: SaveCampaignBody) => api.request<Campaign>(`${campaigns}/${id}`, { method: 'PUT', body }),
    duplicate: (id: string) => api.request<Campaign>(`${campaigns}/${id}/duplicate`, { method: 'POST' }),
    remove: (id: string) => api.request<null>(`${campaigns}/${id}`, { method: 'DELETE' }),
    schedule: (id: string, scheduledAt: string, expectedUpdatedAt: string) =>
      api.request<Campaign>(`${campaigns}/${id}/schedule`, { method: 'POST', body: { scheduledAt, expectedUpdatedAt } }),
    unschedule: (id: string) => api.request<Campaign>(`${campaigns}/${id}/unschedule`, { method: 'POST' }),
    audience: (workspaceId: string) => api.request<AudienceOptions>(`${campaigns}/audience${queryString({ workspaceId })}`),
    countAudience: (workspaceId: string, audience: CampaignAudience) =>
      api.request<{ recipients: number }>(`${campaigns}/audience/count`, { method: 'POST', body: { workspaceId, audience } }),
    contacts: (params: { workspaceId: string; status?: string; search?: string; page?: number }) =>
      api.request<ContactPage>(`${contacts}${queryString({ ...params })}`),
    importContacts: (workspaceId: string, file: File) => {
      const form = new FormData();
      form.append('workspaceId', workspaceId);
      form.append('file', file);
      return api.request<ContactImportResult>(`${contacts}/import`, { method: 'POST', body: form });
    },
    addContact: (body: SaveContactBody) => api.request<Contact>(contacts, { method: 'POST', body }),
    updateContact: (id: string, body: SaveContactBody) => api.request<Contact>(`${contacts}/${id}`, { method: 'PUT', body }),
    removeContact: (id: string) => api.request<null>(`${contacts}/${id}`, { method: 'DELETE' }),
  };
}

export type CampaignsApi = ReturnType<typeof campaignsApi>;
