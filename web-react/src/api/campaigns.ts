// Campaigns (/v1/campaigns): the types and one function per endpoint. Every request goes through the API
// client, which is the only place that calls fetch. The preview is not fetched: it is an inert HTML page of its own, shown in a
// sandboxed frame, as the email template preview is.

import type { ApiClient } from '@/api/client';
import { queryString, type RichDoc } from '@/api/content';
import type { Layout } from '@/features/admin/designStudio/sdk';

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
  /** Sent emails that carry tracking, so whether they were opened can be known. */
  tracked: number;
  /** Recipients who opened the email. */
  opened: number;
  /** Recipients who followed a link of it. */
  clicked: number;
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

export interface CampaignLogSummary {
  recipients: number;
  sent: number;
  failed: number;
  waiting: number;
  skipped: number;
  /** Emails sent with open and click tracking in them: what `opened` and `clicked` are out of. */
  tracked: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
}

export interface CampaignLogItem {
  id: string;
  email: string;
  name: string;
  /** `pending`, `sending`, `sent`, `failed` or `skipped`. */
  status: string;
  error: string | null;
  sentAt: string | null;
  /** Whether this email could tell of opens and clicks. When false, zero means not known. */
  tracked: boolean;
  opens: number;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  clicks: number;
  firstClickedAt: string | null;
  lastClickedAt: string | null;
  unsubscribedAt: string | null;
}

export interface CampaignLog {
  campaignId: string;
  name: string;
  subject: string;
  status: string;
  scheduledAt: string | null;
  send: CampaignSend | null;
  /** Whether emails sent now would be tracked: recipients must be able to reach the server. */
  trackingAvailable: boolean;
  summary: CampaignLogSummary;
  links: Array<{ url: string; clicks: number; recipients: number }>;
  items: CampaignLogItem[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

export interface CampaignLogParams {
  status?: string;
  activity?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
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

const campaigns = '/v1/campaigns';
/** The address of the saved campaign as the HTML of the email. */
export function campaignPreviewUrl(id: string): string {
  return `${campaigns}/${encodeURIComponent(id)}/preview`;
}

export function campaignsApi(api: ApiClient) {
  return {
    list: (params: CampaignListParams = {}) => api.request<CampaignPage>(`${campaigns}${queryString({ ...params })}`),
    get: (id: string) => api.request<Campaign>(`${campaigns}/${id}`),
    /** Who the campaign was sent to and what they did. Needs contacts.view as well. */
    log: (id: string, params: CampaignLogParams = {}) =>
      api.request<CampaignLog>(`${campaigns}/${encodeURIComponent(id)}/log${queryString({ ...params })}`),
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
    /** The canvas of a campaign drawn with the canvas editor, or null for one written as text. */
    getLayout: (id: string) => api.request<{ layout: Layout | null }>(`${campaigns}/${encodeURIComponent(id)}/layout`),
    saveLayout: (id: string, layout: Layout) =>
      api.request<null>(`${campaigns}/${encodeURIComponent(id)}/layout`, { method: 'PUT', body: { layout } }),
    remove: (id: string) => api.request<null>(`${campaigns}/${id}`, { method: 'DELETE' }),
    schedule: (id: string, scheduledAt: string, expectedUpdatedAt: string) =>
      api.request<Campaign>(`${campaigns}/${id}/schedule`, { method: 'POST', body: { scheduledAt, expectedUpdatedAt } }),
    unschedule: (id: string) => api.request<Campaign>(`${campaigns}/${id}/unschedule`, { method: 'POST' }),
    audience: (workspaceId: string) => api.request<AudienceOptions>(`${campaigns}/audience${queryString({ workspaceId })}`),
    countAudience: (workspaceId: string, audience: CampaignAudience) =>
      api.request<{ recipients: number }>(`${campaigns}/audience/count`, { method: 'POST', body: { workspaceId, audience } }),
  };
}

export type CampaignsApi = ReturnType<typeof campaignsApi>;
