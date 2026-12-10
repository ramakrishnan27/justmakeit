import { describe, expect, it } from 'vitest';
import { emailLibraryApi, libraryPreviewUrl, siteEmailLibraryApi, siteLibraryImageUrl, siteLibraryPreviewUrl } from '@/api/emailLibrary';
import { createApiClient } from '@/api/client';
import type { EmailTemplate } from '@/api/emailTemplates';
import { docFromText, emptyDoc } from '@/features/content/richText/doc';
import { readRepositoryFile } from '@/test/repo';
import { jsonResponse, routedFetch } from '@/test/helpers';
import {
  draftFromLibraryCopy,
  draftFromLibraryTemplate,
  draftFromOwnTemplate,
  libraryDraftProblems,
  libraryDraftsEqual,
  libraryLimits,
  newLibraryDraft,
  pictureDoc,
  toLibrarySaveBody,
} from './emailLibrary';

const rules = readRepositoryFile('src/Platform.Email/Services/EmailLibraryRules.cs');
const migration = readRepositoryFile('src/Platform.Core/Infrastructure/Migrations/025_email_library.sql');
const layoutMigration = readRepositoryFile('src/Platform.Core/Infrastructure/Migrations/026_email_library_layouts.sql');
const richText = readRepositoryFile('src/Platform.Core/Helpers/RichText/RichTextDocument.cs');
const siteController = readRepositoryFile('src/Platform.Email/Controllers/SiteEmailLibraryController.cs');
const memberController = readRepositoryFile('src/Platform.Email/Controllers/EmailLibraryController.cs');

describe('the limits of a design (read from the server source)', () => {
  it('are the ones the rules and the table enforce', () => {
    const constant = (name: string) => Number(new RegExp(`${name} = ([\\w.]+)`).exec(rules)?.[1]);
    expect(constant('MaxDescription')).toBe(libraryLimits.description);
    expect(rules).toContain('MaxName = EmailTemplateRules.MaxName');
    expect(rules).toContain('MaxSubject = EmailTemplateRules.MaxSubject');
    expect(rules).toContain('MaxPreviewText = EmailTemplateRules.MaxPreviewText');
    expect(migration).toContain(`char_length(name) BETWEEN 1 AND ${libraryLimits.name}`);
    expect(migration).toContain(`char_length(description) <= ${libraryLimits.description}`);
    expect(migration).toContain(`char_length(subject) BETWEEN 1 AND ${libraryLimits.subject}`);
    expect(migration).toContain(`char_length(preview_text) <= ${libraryLimits.previewText}`);
  });
});

describe('the canvas layout (read from the server source)', () => {
  it('is kept within what the table holds: the service counts bytes and leaves room for the spacing PostgreSQL adds', () => {
    const bytes = Number(/MaxLayoutBytes = ([\d_]+)/.exec(rules)?.[1]?.replaceAll('_', ''));
    expect(bytes).toBeGreaterThan(0);
    expect(bytes * 1.15).toBeLessThan(1_048_576);
    expect(layoutMigration).toContain('octet_length(layout_doc::text) <= 1048576');
  });

  it('is a table the application role cannot touch, reached only through the two Site admin functions', () => {
    expect(layoutMigration).toMatch(/REVOKE ALL ON email_library_layouts FROM app_user/);
    expect(layoutMigration).toContain('site_admin_email_library_layout_get');
    expect(layoutMigration).toContain('site_admin_email_library_layout_set');
  });

  it('is read and written at the address of the design itself', () => {
    expect(siteController).toContain('[HttpGet("{id:guid}/layout")]');
    expect(siteController).toContain('[HttpPut("{id:guid}/layout")]');
  });

  it('is sent as { layout }, which is the field the server reads', () => {
    expect(readRepositoryFile('src/Platform.Email/DTOs/EmailLibraryDtos.cs')).toMatch(/class SaveLibraryLayoutRequest\s*\{[^}]*JsonElement\? Layout/);
  });

  it('holds a design as one picture whose attributes are the ones the rich text validator knows', () => {
    const attrs = Object.keys((pictureDoc('p1', 'n').content?.[0]?.attrs ?? {}) as Record<string, unknown>);
    expect(attrs.sort()).toEqual(['alt', 'imageId', 'size', 'textAlign']);
    for (const name of attrs) {
      expect(richText).toContain(`"${name}"`);
    }
  });
});

describe('the addresses (read from the server controllers)', () => {
  it('are the routes the controllers have', () => {
    expect(siteController).toContain('[Route("v1/site/email-library")]');
    expect(memberController).toContain('[Route("v1/email/library")]');
    expect(siteController).toContain('[HttpGet("{id:guid}/preview")]');
    expect(memberController).toContain('[HttpGet("{id:guid}/preview")]');
    expect(siteController).toContain('[HttpGet("images/{id:guid}")]');
    expect(memberController).toContain('[HttpPost("{id:guid}/copy")]');
    expect(siteController).toContain('[HttpPut("{id:guid}/published")]');
    expect(siteController).toContain('[HttpPost("images")]');
  });

  it('are built from them, with the id escaped', () => {
    expect(libraryPreviewUrl('d1')).toBe('/v1/email/library/d1/preview');
    expect(siteLibraryPreviewUrl('d1')).toBe('/v1/site/email-library/d1/preview');
    expect(siteLibraryImageUrl('p1')).toBe('/v1/site/email-library/images/p1');
    expect(siteLibraryPreviewUrl('a/b?c')).toBe('/v1/site/email-library/a%2Fb%3Fc/preview');
  });
});

describe('the clients', () => {
  function client(routes: Parameters<typeof routedFetch>[0]) {
    const fetcher = routedFetch(routes);
    return { api: createApiClient({ fetchFn: fetcher }), fetcher };
  }

  it('asks the library for the designs, and for a copy into one product or client', async () => {
    const { api, fetcher } = client({
      'GET /v1/email/library': jsonResponse(200, []),
      'POST /v1/email/library/d1/copy': jsonResponse(200, { name: 'n', subject: 's', previewText: '', bodyDoc: emptyDoc() }),
    });

    await emailLibraryApi(api).list();
    await emailLibraryApi(api).copy('d1', 'w1');

    expect(fetcher.calls.map((call) => `${call.init.method ?? 'GET'} ${call.path}`)).toEqual(['GET /v1/email/library', 'POST /v1/email/library/d1/copy']);
    expect(JSON.parse(String(fetcher.calls[1]!.init.body))).toEqual({ workspaceId: 'w1' });
  });

  it('reads and keeps the canvas of a design at its own address, as { layout }', async () => {
    const layout = { frame: { width: 1104, height: 1500 }, objects: [] };
    const { api, fetcher } = client({
      'GET /v1/site/email-library/d1/layout': jsonResponse(200, { layout }),
      'PUT /v1/site/email-library/d1/layout': new Response(null, { status: 204 }),
    });

    const read = await siteEmailLibraryApi(api).getLayout('d1');
    await siteEmailLibraryApi(api).saveLayout('d1', layout as never);

    expect(read.layout).toEqual(layout);
    expect(fetcher.calls.map((call) => `${call.init.method ?? 'GET'} ${call.path}`)).toEqual([
      'GET /v1/site/email-library/d1/layout',
      'PUT /v1/site/email-library/d1/layout',
    ]);
    expect(JSON.parse(String(fetcher.calls[1]!.init.body))).toEqual({ layout });
  });

  it('sends a picture to the Site admin library as a form, without a JSON content type', async () => {
    const { api, fetcher } = client({
      'POST /v1/site/email-library/images': jsonResponse(201, { id: 'p1', contentType: 'image/png', size: 3 }),
    });

    const created = await siteEmailLibraryApi(api).uploadImage(new File([new Uint8Array([1, 2, 3])], 'door.png', { type: 'image/png' }));

    expect(created.id).toBe('p1');
    const call = fetcher.calls[0]!;
    expect(call.init.body).toBeInstanceOf(FormData);
    expect((call.init.body as FormData).get('file')).toBeInstanceOf(File);
    expect(call.headers['Content-Type']).toBeUndefined();
  });
});

describe('the drafts', () => {
  const template = (overrides: Partial<EmailTemplate> = {}): EmailTemplate => ({
    id: 'e1',
    workspaceId: 'w1',
    name: 'News',
    subject: 'The news',
    previewText: 'Peek',
    bodyDoc: docFromText('Body'),
    bodyText: 'Body',
    createdAt: 'x',
    updatedAt: 'x',
    ...overrides,
  });

  it('a new design is empty, and needs only a name', () => {
    expect(libraryDraftProblems(newLibraryDraft())).toEqual({ name: 'Name is required.' });
    expect(libraryDraftProblems({ ...newLibraryDraft(), name: '   ' })).toEqual({ name: 'Name is required.' });
    expect(libraryDraftProblems({ ...newLibraryDraft(), name: 'n' })).toEqual({});
  });

  it('a save trims the lines, sends no subject or preview text, and names the version only when editing', () => {
    const draft = { name: ' Welcome ', description: ' hi ' };
    const doc = pictureDoc('p1', 'Welcome');

    expect(toLibrarySaveBody(draft, doc, { isPublished: false })).toEqual({ name: 'Welcome', description: 'hi', bodyDoc: doc, isPublished: false });
    expect(toLibrarySaveBody(draft, doc, { expectedUpdatedAt: 'v1' })).toMatchObject({ expectedUpdatedAt: 'v1' });
    expect(toLibrarySaveBody(draft, doc)).not.toHaveProperty('expectedUpdatedAt');
    expect(toLibrarySaveBody(draft, doc)).not.toHaveProperty('isPublished');
    expect(toLibrarySaveBody(draft, doc)).not.toHaveProperty('subject');
    expect(toLibrarySaveBody(draft, doc)).not.toHaveProperty('previewText');
  });

  it('a drawn design is one centred picture at the widest size, described by its name and cut to what a description takes', () => {
    expect(pictureDoc('p1', ' Welcome ')).toEqual({
      type: 'doc',
      content: [{ type: 'emailImage', attrs: { imageId: 'p1', alt: 'Welcome', size: 'large', textAlign: 'center' } }],
    });
    const long = pictureDoc('p1', 'x'.repeat(300)).content?.[0]?.attrs?.alt as string;
    expect(long).toHaveLength(200);
  });

  it('knows when a draft is as it was saved', () => {
    const a = draftFromLibraryTemplate({
      id: 'd1',
      name: 'n',
      description: 'd',
      subject: 's',
      previewText: 'p',
      isPublished: true,
      createdAt: 'x',
      updatedAt: 'x',
      bodyDoc: docFromText('b'),
      bodyText: 'b',
    });

    expect(a).toEqual({ name: 'n', description: 'd' });
    expect(libraryDraftsEqual(a, { ...a })).toBe(true);
    expect(libraryDraftsEqual(a, { ...a, name: 'other' })).toBe(false);
    expect(libraryDraftsEqual(a, { ...a, description: 'other' })).toBe(false);
  });

  it('a copied design becomes a draft for the product or client, cut to what a template takes', () => {
    const draft = draftFromLibraryCopy('w2', {
      name: ` ${'a'.repeat(200)} `,
      subject: 'S'.repeat(300),
      previewText: 'p'.repeat(200),
      bodyDoc: docFromText('Hello'),
    });

    expect(draft.workspaceId).toBe('w2');
    expect(draft.name).toHaveLength(120);
    expect(draft.subject).toHaveLength(200);
    expect(draft.previewText).toHaveLength(150);
    expect(draft.bodyDoc).toEqual(docFromText('Hello'));
  });

  it('one of the organizations own templates becomes "Copy of ...", in the same product or client, with its pictures', () => {
    const draft = draftFromOwnTemplate(template({ workspaceId: 'w3' }));

    expect(draft).toEqual({ workspaceId: 'w3', name: 'Copy of News', subject: 'The news', previewText: 'Peek', bodyDoc: docFromText('Body') });
    expect(draftFromOwnTemplate(template({ name: 'n'.repeat(120) })).name).toHaveLength(120);
  });
});
