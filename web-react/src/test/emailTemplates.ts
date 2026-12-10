// A fake of /v1/email/templates for the page tests: it keeps the templates in memory and answers the way the real one does (the list by
// product with paging, the unique name, the version check, Email not enabled). It sits on the fake content server, which gives the
// member session, the workspaces and the saved Content Studio templates that can be copied.

import type { Template } from '@/api/content';
import type { EmailTemplate } from '@/api/emailTemplates';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { PERMISSIONS } from '@/access/permissions';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { contentServer } from './content';
import { jsonResponse, type Handler, type RecordedCall } from './helpers';
import type { MemberOptions } from './renderApp';

export const sevenOClock = '2026-11-30T07:00:00.0000000+00:00';

export function emailTemplate(id: string, overrides: Partial<EmailTemplate> = {}): EmailTemplate {
  return {
    id,
    workspaceId: 'w1',
    name: `Email ${id}`,
    subject: `Subject ${id}`,
    previewText: '',
    bodyDoc: docFromText(`Body of ${id}`),
    bodyText: `Body of ${id}`,
    createdAt: sevenOClock,
    updatedAt: sevenOClock,
    ...overrides,
  };
}

export const emailPermissions = [
  PERMISSIONS.dashboardView,
  PERMISSIONS.workspacesView,
  PERMISSIONS.contentStudioView,
  PERMISSIONS.contentStudioCreate,
  PERMISSIONS.emailTemplatesView,
  PERMISSIONS.emailTemplatesManage,
];

export interface EmailServerOptions {
  templates?: EmailTemplate[];
  /** The canvas of the templates that were drawn, by template id. A template with none was written as text. */
  layouts?: Record<string, Layout>;
  /** The saved Content Studio templates. */
  saved?: Template[];
  workspaces?: Array<{ id: string; name: string; createdAt: string }>;
  emailEnabled?: boolean;
  permissions?: string[];
  member?: MemberOptions;
}

export interface EmailServer {
  routes: Record<string, Handler>;
  templates: EmailTemplate[];
  /** The canvas kept for each drawn template, by id. */
  layouts: Record<string, Layout>;
  /** The pictures uploaded to /v1/email/images (the canvas editor uploads the picture of a drawn email). */
  uploads: FormData[];
  /** Every request made to /v1/email/templates, as "METHOD path". */
  requests: string[];
  /** The JSON body of every request that had one. */
  bodies: Array<{ route: string; body: Record<string, unknown> }>;
}

export function emailServer(options: EmailServerOptions = {}, overrides: Record<string, Handler> = {}): EmailServer {
  const {
    templates = [],
    layouts = {},
    saved = [],
    workspaces = [{ id: 'w1', name: 'Main', createdAt: '2026-03-05T10:30:00Z' }],
    emailEnabled = true,
    permissions = emailPermissions,
    member = {},
  } = options;

  const content = contentServer({ templates: saved, workspaces, permissions, member }, overrides);
  const server: EmailServer = { routes: {}, templates: [...templates], layouts: { ...layouts }, uploads: [], requests: [], bodies: [] };
  let counter = 0;
  const stamp = () => `2026-11-30T08:00:${String((counter += 1)).padStart(2, '0')}.0000000+00:00`;

  const problem = (status: number, code: string, detail = 'Not allowed.') => jsonResponse(status, { code, detail });
  const missing = () => problem(404, 'email_template_not_found', 'That email template was not found.');
  const idOf = (call: RecordedCall) => call.path.split('?')[0]!.split('/')[4] ?? '';
  const find = (id: string) => server.templates.find((t) => t.id === id);
  const nameTaken = (workspaceId: string, name: string, except?: string) =>
    server.templates.some((t) => t.id !== except && t.workspaceId === workspaceId && t.name.toLowerCase() === name.toLowerCase());

  function record(call: RecordedCall): Record<string, unknown> {
    const method = call.init.method ?? 'GET';
    server.requests.push(`${method} ${call.path}`);
    if (call.init.body === undefined) {
      return {};
    }
    const body = JSON.parse(String(call.init.body)) as Record<string, unknown>;
    server.bodies.push({ route: `${method} ${call.path}`, body });
    return body;
  }

  const values = (body: Record<string, unknown>) => {
    const bodyDoc = body.bodyDoc as EmailTemplate['bodyDoc'];
    return {
      name: String(body.name),
      subject: String(body.subject),
      previewText: String(body.previewText ?? ''),
      bodyDoc,
      bodyText: plainText(bodyDoc),
    };
  };

  const dynamic: Array<[RegExp, Handler]> = [
    [
      // The content list as the server builds it: here it holds email templates only.
      /^GET \/v1\/content\/posts(\?.*)?$/,
      (call) => {
        record(call);
        const query = new URL(call.path, 'http://x').searchParams;
        const workspace = query.get('workspaceId');
        const type = query.get('type');
        const page = Number(query.get('page') ?? 1);
        const pageSize = Number(query.get('pageSize') ?? 20);
        const applies = permissions.includes(PERMISSIONS.emailTemplatesView) && !query.get('status') && !query.get('platform');
        const matching = applies ? server.templates.filter((t) => !workspace || t.workspaceId === workspace) : [];
        const listed = type === null || type === 'email_template' ? matching : [];
        return jsonResponse(200, {
          items: listed.slice((page - 1) * pageSize, page * pageSize).map((t) => ({
            id: t.id,
            workspaceId: t.workspaceId,
            contentType: 'email_template',
            title: t.name,
            excerpt: t.subject,
            status: 'template',
            visibility: '',
            platforms: [],
            tags: [],
            scheduledAt: null,
            publishedAt: null,
            createdAt: t.createdAt,
            updatedAt: t.updatedAt,
          })),
          page,
          pageSize,
          totalCount: listed.length,
          totalPages: Math.ceil(listed.length / pageSize),
          typeCounts: { social_post: 0, blog_post: 0, video_script: 0, carousel: 0, short_reel: 0, email_template: matching.length, all: matching.length },
          emailEnabled,
        });
      },
    ],
    [
      /^GET \/v1\/email\/templates(\?.*)?$/,
      (call) => {
        record(call);
        const query = new URL(call.path, 'http://x').searchParams;
        const workspace = query.get('workspaceId');
        const page = Number(query.get('page') ?? 1);
        const pageSize = Number(query.get('pageSize') ?? 24);
        const matching = server.templates.filter((t) => !workspace || t.workspaceId === workspace);
        return jsonResponse(200, {
          items: matching.slice((page - 1) * pageSize, page * pageSize).map(({ bodyDoc: _doc, bodyText, ...item }) => ({ ...item, excerpt: bodyText.slice(0, 160) })),
          page,
          pageSize,
          totalCount: matching.length,
          totalPages: Math.ceil(matching.length / pageSize),
          emailEnabled,
        });
      },
    ],
    [
      /^GET \/v1\/email\/templates\/[^/?]+$/,
      (call) => {
        record(call);
        const found = find(idOf(call));
        return found ? jsonResponse(200, found) : missing();
      },
    ],
    [
      /^POST \/v1\/email\/images$/,
      (call) => {
        server.requests.push('POST /v1/email/images');
        server.uploads.push(call.init.body as FormData);
        return jsonResponse(201, { id: `pic-${server.uploads.length}`, workspaceId: 'w1', contentType: 'image/png', size: 100 });
      },
    ],
    [
      /^GET \/v1\/email\/templates\/[^/?]+\/layout$/,
      (call) => {
        record(call);
        return find(idOf(call)) ? jsonResponse(200, { layout: server.layouts[idOf(call)] ?? null }) : missing();
      },
    ],
    [
      /^PUT \/v1\/email\/templates\/[^/?]+\/layout$/,
      (call) => {
        const body = record(call);
        if (!find(idOf(call))) {
          return missing();
        }
        server.layouts[idOf(call)] = body.layout as Layout;
        return new Response(null, { status: 204 });
      },
    ],
    [
      /^POST \/v1\/email\/templates$/,
      (call) => {
        const body = record(call);
        if (!emailEnabled) {
          return problem(409, 'platform_not_enabled');
        }
        const workspaceId = String(body.workspaceId);
        if (nameTaken(workspaceId, String(body.name))) {
          return problem(409, 'email_template_exists');
        }
        const at = stamp();
        const created = emailTemplate(`new-${counter}`, { ...values(body), workspaceId, createdAt: at, updatedAt: at });
        server.templates.unshift(created);
        return jsonResponse(201, created);
      },
    ],
    [
      /^PUT \/v1\/email\/templates\/[^/?]+$/,
      (call) => {
        const body = record(call);
        const found = find(idOf(call));
        if (!found) {
          return missing();
        }
        if (!emailEnabled) {
          return problem(409, 'platform_not_enabled');
        }
        if (body.expectedUpdatedAt !== found.updatedAt) {
          return problem(409, 'email_template_changed');
        }
        if (nameTaken(found.workspaceId, String(body.name), found.id)) {
          return problem(409, 'email_template_exists');
        }
        Object.assign(found, values(body), { updatedAt: stamp() });
        return jsonResponse(200, found);
      },
    ],
    [
      /^POST \/v1\/email\/templates\/[^/?]+\/duplicate$/,
      (call) => {
        record(call);
        const found = find(idOf(call));
        if (!found) {
          return missing();
        }
        if (!emailEnabled) {
          return problem(409, 'platform_not_enabled');
        }
        const at = stamp();
        const copy = { ...found, id: `copy-${counter}`, name: `Copy of ${found.name}`, createdAt: at, updatedAt: at };
        server.templates.unshift(copy);
        return jsonResponse(201, copy);
      },
    ],
    [
      /^DELETE \/v1\/email\/templates\/[^/?]+$/,
      (call) => {
        record(call);
        const found = find(idOf(call));
        if (!found) {
          return missing();
        }
        server.templates.splice(server.templates.indexOf(found), 1);
        return new Response(null, { status: 204 });
      },
    ],
  ];

  server.routes = new Proxy(content.routes, {
    get(target, key) {
      if (typeof key !== 'string') {
        return undefined;
      }
      return overrides[key] ?? dynamic.find(([pattern]) => pattern.test(key))?.[1] ?? target[key];
    },
  });
  return server;
}
