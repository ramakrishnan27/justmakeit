// A fake of /v1/campaigns and /v1/contacts for the page tests: it answers the way the real one does for what the pages ask. It sits
// on the fake email server, which gives the member session, the workspaces and the saved email templates.

import type { Campaign, CampaignLog } from '@/api/campaigns';
import type { Contact } from '@/api/contacts';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { PERMISSIONS } from '@/access/permissions';
import { docFromText } from '@/features/content/richText/doc';
import { emailServer, type EmailServerOptions } from './emailTemplates';
import { jsonResponse, type Handler, type RecordedCall } from './helpers';

const at = '2026-11-30T07:00:00.0000000+00:00';

export function campaign(id: string, overrides: Partial<Campaign> = {}): Campaign {
  return {
    id,
    workspaceId: 'w1',
    channel: 'email',
    name: `Campaign ${id}`,
    subject: `Subject ${id}`,
    previewText: '',
    bodyDoc: docFromText('Hello'),
    bodyText: 'Hello',
    audience: { locations: [], productNames: [], clientNames: [] },
    status: 'draft',
    scheduledAt: null,
    recipients: 3,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export function contact(id: string, overrides: Partial<Contact> = {}): Contact {
  return {
    id,
    workspaceId: 'w1',
    name: `Person ${id}`,
    email: `${id}@example.com`,
    mobile: '9876543210',
    location: 'Chennai',
    productName: 'Pro',
    clientName: 'Acme',
    status: 'active',
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

export const campaignPermissions = [
  PERMISSIONS.dashboardView,
  PERMISSIONS.workspacesView,
  PERMISSIONS.campaignsView,
  PERMISSIONS.campaignsCreate,
  PERMISSIONS.campaignsSchedule,
  PERMISSIONS.contactsView,
  PERMISSIONS.contactsManage,
  PERMISSIONS.emailTemplatesView,
];

/** A report: one recipient who opened twice and clicked, and one the mail server refused. */
export function campaignLog(campaignId: string, overrides: Partial<CampaignLog> = {}): CampaignLog {
  const none = {
    opens: 0,
    firstOpenedAt: null,
    lastOpenedAt: null,
    clicks: 0,
    firstClickedAt: null,
    lastClickedAt: null,
    unsubscribedAt: null,
  };
  return {
    campaignId,
    name: `Campaign ${campaignId}`,
    subject: 'Hello',
    status: 'sent',
    scheduledAt: '2026-11-30T09:00:00Z',
    send: { sent: 1, failed: 1, waiting: 0, tracked: 1, opened: 1, clicked: 1, problem: null, detail: null },
    trackingAvailable: true,
    summary: { recipients: 2, sent: 1, failed: 1, waiting: 0, skipped: 0, tracked: 1, opened: 1, clicked: 1, unsubscribed: 0 },
    links: [{ url: 'https://shop.example.com/offer', clicks: 3, recipients: 1 }],
    items: [
      {
        ...none,
        id: 'd1',
        email: 'asha@example.com',
        name: 'Asha',
        status: 'sent',
        error: null,
        sentAt: '2026-11-30T09:00:05Z',
        tracked: true,
        opens: 2,
        firstOpenedAt: '2026-11-30T10:00:00Z',
        lastOpenedAt: '2026-11-30T11:00:00Z',
        clicks: 3,
        firstClickedAt: '2026-11-30T10:01:00Z',
        lastClickedAt: '2026-11-30T10:05:00Z',
      },
      { ...none, id: 'd2', email: 'ben@example.com', name: 'Ben', status: 'failed', error: '550 no such mailbox', sentAt: null, tracked: false },
    ],
    page: 1,
    pageSize: 25,
    totalCount: 2,
    totalPages: 1,
    ...overrides,
  };
}

export function campaignServer(options: EmailServerOptions & { campaigns?: Campaign[]; contacts?: Contact[]; campaignLayouts?: Record<string, Layout> } = {}) {
  const { campaigns = [], contacts = [], campaignLayouts = {}, emailEnabled = true, permissions = campaignPermissions, ...rest } = options;
  const email = emailServer({ ...rest, emailEnabled, permissions });
  const stored = [...campaigns];
  const layouts: Record<string, Layout> = { ...campaignLayouts };
  const requests: string[] = [];
  const bodies: Array<{ route: string; body: Record<string, unknown> }> = [];
  let version = 0;

  const record = (call: RecordedCall) => {
    const route = `${call.init.method ?? 'GET'} ${call.path}`;
    requests.push(route);
    if (typeof call.init.body !== 'string') {
      return {} as Record<string, unknown>;
    }
    const body = JSON.parse(call.init.body) as Record<string, unknown>;
    bodies.push({ route, body });
    return body;
  };
  const find = (call: RecordedCall) => stored.find((c) => c.id === call.path.split('?')[0]!.split('/')[3]);
  const missing = () => jsonResponse(404, { code: 'campaign_not_found' });
  const touch = (c: Campaign, change: Partial<Campaign>) =>
    Object.assign(c, change, { updatedAt: `2026-11-30T08:00:0${(version += 1) % 10}.0000000+00:00` });
  const page = (items: unknown[]) => ({ items, page: 1, pageSize: 25, totalCount: items.length, totalPages: items.length > 0 ? 1 : 0 });

  const dynamic: Array<[RegExp, (call: RecordedCall) => Response]> = [
    [
      /^GET \/v1\/campaigns\/[^/?]+\/layout$/,
      (call) => (find(call) ? jsonResponse(200, { layout: layouts[find(call)!.id] ?? null }) : missing()),
    ],
    [
      /^PUT \/v1\/campaigns\/[^/?]+\/layout$/,
      (call) => {
        const found = find(call);
        if (!found) {
          return missing();
        }
        layouts[found.id] = (JSON.parse(String(call.init.body)) as { layout: Layout }).layout;
        return new Response(null, { status: 204 });
      },
    ],
    [
      /^GET \/v1\/campaigns(\?.*)?$/,
      () =>
        jsonResponse(200, {
          ...page(stored.map((c) => ({ ...c, excerpt: c.bodyText }))),
          channelCounts: { all: stored.length, email: stored.length, sms: 0, whatsapp: 0, telegram: 0 },
          emailEnabled,
        }),
    ],
    [
      /^GET \/v1\/campaigns\/audience\?.*$/,
      () =>
        jsonResponse(200, {
          totalContacts: 5,
          reachable: 4,
          locations: [{ value: 'Chennai', contacts: 2 }],
          productNames: [{ value: 'Pro', contacts: 3 }],
          clientNames: [{ value: 'Acme', contacts: 4 }],
        }),
    ],
    [
      /^POST \/v1\/campaigns\/audience\/count$/,
      (call) => {
        const audience = (JSON.parse(String(call.init.body)) as { audience: Campaign['audience'] }).audience;
        return jsonResponse(200, { recipients: audience.locations.length > 0 ? 2 : 4 });
      },
    ],
    [
      /^GET \/v1\/campaigns\/[^/?]+\/log(\?.*)?$/,
      (call) => {
        const found = find(call);
        return found ? jsonResponse(200, campaignLog(found.id)) : missing();
      },
    ],
    [
      /^GET \/v1\/campaigns\/[^/?]+$/,
      (call) => {
        const found = find(call);
        return found ? jsonResponse(200, found) : missing();
      },
    ],
    [
      /^POST \/v1\/campaigns$/,
      (call) => {
        const body = JSON.parse(String(call.init.body)) as Partial<Campaign>;
        const created = campaign('c9', { ...body, bodyDoc: body.bodyDoc ?? docFromText(''), bodyText: body.bodyDoc ? 'Hello' : '' });
        stored.unshift(created);
        return jsonResponse(201, created);
      },
    ],
    [
      /^POST \/v1\/campaigns\/[^/?]+\/schedule$/,
      (call) => {
        const body = JSON.parse(String(call.init.body)) as { scheduledAt: string };
        return jsonResponse(200, touch(find(call)!, { status: 'scheduled', scheduledAt: body.scheduledAt }));
      },
    ],
    [
      /^PUT \/v1\/campaigns\/[^/?]+$/,
      (call) => {
        const found = find(call);
        if (!found) {
          return missing();
        }
        // As the server does: a sent or sending one is refused, and a scheduled or failed one keeps its status and its time.
        if (found.status === 'sent' || found.status === 'sending') {
          return jsonResponse(409, { code: 'campaign_not_editable' });
        }
        const { scheduledAt, status, ...content } = JSON.parse(String(call.init.body)) as Partial<Campaign>;
        void status;
        return jsonResponse(200, touch(found, { ...content, bodyText: 'Hello', ...(found.status === 'draft' ? { scheduledAt } : {}) }));
      },
    ],
    [/^POST \/v1\/campaigns\/[^/?]+\/unschedule$/, (call) => jsonResponse(200, touch(find(call)!, { status: 'draft' }))],
    [
      /^DELETE \/v1\/campaigns\/[^/?]+$/,
      (call) => {
        stored.splice(stored.indexOf(find(call)!), 1);
        return new Response(null, { status: 204 });
      },
    ],
    [/^GET \/v1\/contacts\?.*$/, () => jsonResponse(200, page(people))],
    [
      /^POST \/v1\/contacts\/import$/,
      () => jsonResponse(200, { added: 2, updated: 1, rejected: 1, problems: [{ row: 4, message: 'Customer Email is not an email address.' }] }),
    ],
  ];

  const people = [...contacts];
  dynamic.push(
    [
      /^POST \/v1\/contacts$/,
      (call) => {
        const body = JSON.parse(String(call.init.body)) as Partial<Contact>;
        if (body.email && people.some((c) => c.email === body.email)) {
          return jsonResponse(409, { code: 'contact_exists' });
        }
        const created = contact('added', body);
        people.unshift(created);
        return jsonResponse(201, created);
      },
    ],
    [
      /^PUT \/v1\/contacts\/[^/?]+$/,
      (call) => {
        const body = JSON.parse(String(call.init.body)) as Partial<Contact> & { expectedUpdatedAt: string };
        const found = people.find((c) => c.id === call.path.split('/')[3])!;
        if (body.expectedUpdatedAt !== found.updatedAt) {
          return jsonResponse(409, { code: 'contact_changed' });
        }
        const { expectedUpdatedAt: _version, ...change } = body;
        return jsonResponse(200, Object.assign(found, change));
      },
    ],
  );

  const routes = new Proxy(email.routes, {
    get(target, key) {
      if (typeof key !== 'string') {
        return undefined;
      }
      const found = dynamic.find(([pattern]) => pattern.test(key))?.[1];
      if (!found) {
        return target[key];
      }
      const handler: Handler = (call) => {
        record(call);
        return found(call);
      };
      return handler;
    },
  });

  return { routes, requests, bodies, stored, layouts, uploads: email.uploads };
}
