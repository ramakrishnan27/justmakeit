// What the campaign pages hold, and the rules they can check before asking the server. Plain TypeScript, no React. The server checks
// everything again; a test keeps the limits equal to CampaignRules.cs and ContactImport.cs.

import type { Campaign, CampaignAudience, CampaignChannel, CampaignSend, SaveCampaignBody } from '@/api/campaigns';
import type { RichDoc } from '@/api/content';
import type { EmailTemplate } from '@/api/emailTemplates';
import type { BadgeTone } from '@/components/ui/Badge';
import { fromLocalInput, toLocalInput } from '@/features/content/localTime';
import { emptyDoc, isDocEmpty } from '@/features/content/richText/doc';

export const campaignLimits = Object.freeze({ name: 120, subject: 200, previewText: 150 });
export const contactFileLimits = Object.freeze({ bytes: 5 * 1024 * 1024, rows: 20_000 });

/** The kinds of campaign. Only email can be written so far; the others are shown as coming soon. */
export const CAMPAIGN_CHANNELS: ReadonlyArray<{ value: CampaignChannel; label: string; available: boolean }> = [
  { value: 'email', label: 'Email', available: true },
  { value: 'sms', label: 'SMS', available: false },
  { value: 'whatsapp', label: 'WhatsApp', available: false },
  { value: 'telegram', label: 'Telegram', available: false },
];

export function channelLabel(channel: string): string {
  return CAMPAIGN_CHANNELS.find((entry) => entry.value === channel)?.label ?? channel;
}

const statuses: Record<string, { label: string; tone: BadgeTone }> = {
  draft: { label: 'Draft', tone: 'muted' },
  scheduled: { label: 'Scheduled', tone: 'accent' },
  sending: { label: 'Sending', tone: 'trial' },
  sent: { label: 'Sent', tone: 'paid' },
  failed: { label: 'Failed', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
};

/** The statuses the list can be narrowed to. */
export const CAMPAIGN_STATUS_FILTERS = [
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'sending', label: 'Sending' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
] as const;

/** Words for every reason a campaign stops (a test compares the codes with the server's). */
export const SEND_PROBLEMS: Readonly<Record<string, string>> = {
  missed_time: 'Its time passed while the server was not running, so it was not sent.',
  workspace_deleted: 'Its product or client was deleted.',
  platform_not_enabled: 'Email is not enabled for your organization.',
  no_email_hosting: 'There is no email hosting configuration for it. Add one under Platform, Email.',
  sending_not_configured: 'The server is not set up to send campaigns. Ask the platform administrator.',
  password_unreadable: 'The stored mail password cannot be read. Enter it again in the email hosting configuration.',
  no_recipients: 'There was nobody to send to.',
  all_failed: 'The mail server refused every recipient.',
  host_not_found: 'The mail server name was not found.',
  host_not_allowed: 'The mail server is on a private network, which is not allowed.',
  connection_failed: 'The mail server could not be reached.',
  timeout: 'The mail server took too long to answer.',
  tls_failed: 'A secure connection to the mail server could not be made.',
  tls_not_offered: 'The mail server does not offer a secure connection.',
  authentication_failed: 'The mail server did not accept the username or password.',
  sender_rejected: 'The mail server did not accept the sender address.',
};

export const sendProblemText = (problem: string) => SEND_PROBLEMS[problem] ?? 'Sending stopped.';

/** "2 sent · 1 failed". Empty when there is nothing to count. */
export function sendCounts(send: CampaignSend): string {
  const parts = [
    send.sent > 0 ? `${send.sent} sent` : null,
    send.failed > 0 ? `${send.failed} failed` : null,
    send.waiting > 0 ? `${send.waiting} not sent yet` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

/** What taking a campaign back to draft is called for its status, or null when it cannot be. */
export function backToDraftLabel(status: string): string | null {
  if (status === 'sending') {
    return 'Stop sending';
  }
  return status === 'scheduled' || status === 'failed' ? 'Back to draft' : null;
}

export const campaignStatusLabel = (status: string) => statuses[status]?.label ?? status;
export const campaignStatusTone = (status: string): BadgeTone => statuses[status]?.tone ?? 'muted';

export const CONTACT_STATUSES = [
  { value: 'active', label: 'Active', tone: 'accent' as BadgeTone },
  { value: 'inactive', label: 'Inactive', tone: 'muted' as BadgeTone },
  { value: 'unsubscribed', label: 'Unsubscribed', tone: 'danger' as BadgeTone },
] as const;

export interface CampaignDraft {
  workspaceId: string;
  name: string;
  subject: string;
  previewText: string;
  bodyDoc: RichDoc;
  audience: CampaignAudience;
  /** The values of a date and a time input, on the person's own clock. */
  date: string;
  time: string;
}

export const everyone = (): CampaignAudience => ({ locations: [], productNames: [], clientNames: [] });

export function newCampaignDraft(workspaceId: string): CampaignDraft {
  return { workspaceId, name: '', subject: '', previewText: '', bodyDoc: emptyDoc(), audience: everyone(), date: '', time: '' };
}

export function draftFromCampaign(campaign: Campaign): CampaignDraft {
  const local = toLocalInput(campaign.scheduledAt);
  return {
    workspaceId: campaign.workspaceId,
    name: campaign.name,
    subject: campaign.subject,
    previewText: campaign.previewText,
    bodyDoc: campaign.bodyDoc,
    audience: campaign.audience,
    date: local.slice(0, 10),
    time: local.slice(11, 16),
  };
}

export function campaignDraftsEqual(a: CampaignDraft, b: CampaignDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The chosen date and time as an instant, or null while either is missing. */
export function scheduledInstant(draft: Pick<CampaignDraft, 'date' | 'time'>): string | null {
  return fromLocalInput(`${draft.date}T${draft.time}`);
}

export function toCampaignSaveBody(draft: CampaignDraft, expectedUpdatedAt?: string): SaveCampaignBody {
  return {
    workspaceId: draft.workspaceId,
    channel: 'email',
    name: draft.name.trim(),
    subject: draft.subject.trim(),
    previewText: draft.previewText.trim(),
    bodyDoc: isDocEmpty(draft.bodyDoc) ? null : draft.bodyDoc,
    audience: draft.audience,
    scheduledAt: scheduledInstant(draft),
    ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
  };
}

/** What is missing before a draft can be saved, by field. Empty when nothing is. */
export function campaignDraftProblems(draft: CampaignDraft): Partial<Record<'name' | 'subject', string>> {
  const problems: Partial<Record<'name' | 'subject', string>> = {};
  if (draft.name.trim().length === 0) {
    problems.name = 'Campaign name is required.';
  }
  if (draft.subject.trim().length === 0) {
    problems.subject = 'Subject line is required.';
  }
  return problems;
}

/** Adds a value to one list of the audience, or takes it out. Letter case does not make two values. */
export function toggleAudienceValue(audience: CampaignAudience, list: keyof CampaignAudience, value: string): CampaignAudience {
  const lower = value.toLowerCase();
  const without = audience[list].filter((entry) => entry.toLowerCase() !== lower);
  return { ...audience, [list]: without.length === audience[list].length ? [...audience[list], value] : without };
}

export const hasValue = (values: readonly string[], value: string) => values.some((entry) => entry.toLowerCase() === value.toLowerCase());

export const isEveryone = (audience: CampaignAudience) =>
  audience.locations.length === 0 && audience.productNames.length === 0 && audience.clientNames.length === 0;

/** The audience in words, for the review step. */
export function describeAudience(audience: CampaignAudience): string {
  if (isEveryone(audience)) {
    return 'All active contacts';
  }
  const parts = [
    audience.locations.length > 0 ? `Location: ${audience.locations.join(', ')}` : null,
    audience.productNames.length > 0 ? `Product: ${audience.productNames.join(', ')}` : null,
    audience.clientNames.length > 0 ? `Client: ${audience.clientNames.join(', ')}` : null,
  ];
  return `Active contacts with ${parts.filter(Boolean).join('; ')}`;
}

/** An email template copied into a campaign. A one-time copy: the two are not linked. A subject already written stays. */
export function applyEmailTemplate(draft: CampaignDraft, template: EmailTemplate): CampaignDraft {
  return {
    ...draft,
    subject: draft.subject.trim().length > 0 ? draft.subject : template.subject,
    previewText: template.previewText,
    bodyDoc: template.bodyDoc,
  };
}

/** Why a chosen file will not be sent, found before anything is sent. Null when it can be. */
export function contactFileProblem(file: Pick<File, 'name' | 'size'>): string | null {
  if (!/\.(csv|txt)$/i.test(file.name)) {
    return 'Choose a CSV file. In Excel, use Save As and pick “CSV UTF-8”.';
  }
  if (file.size === 0) {
    return 'That file is empty.';
  }
  return file.size > contactFileLimits.bytes ? 'The file must be at most 5 MB.' : null;
}
