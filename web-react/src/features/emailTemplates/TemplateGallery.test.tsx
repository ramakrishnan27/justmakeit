import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { LibraryCopy, LibraryDesign } from '@/api/emailLibrary';
import type { RichDoc } from '@/api/content';
import { PERMISSIONS } from '@/access/permissions';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { emailServer, emailTemplate, type EmailServerOptions } from '@/test/emailTemplates';
import { jsonResponse, type Handler, type RecordedCall } from '@/test/helpers';
import { renderApp } from '@/test/renderApp';

// Tiptap needs a real browser; here the editor is a plain text box that speaks the same language (a document in, a document out).
vi.mock('@/features/content/richText/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange, disabled, labelledBy }: { value: RichDoc; onChange: (doc: RichDoc) => void; disabled?: boolean; labelledBy: string }) => (
    <textarea aria-labelledby={labelledBy} disabled={disabled} value={plainText(value)} onChange={(event) => onChange(docFromText(event.target.value))} />
  ),
}));

const location = () => screen.getByTestId('location').textContent;

const welcome: LibraryDesign = {
  id: 'd1',
  name: 'Welcome',
  description: 'A friendly hello for new customers',
  subject: 'Welcome aboard',
  previewText: 'We are glad you are here',
  updatedAt: '2026-12-09T10:00:00Z',
};
const sale: LibraryDesign = { ...welcome, id: 'd2', name: 'Sale', description: '', subject: 'Big sale', previewText: '' };

const copyOf = (overrides: Partial<LibraryCopy> = {}): LibraryCopy => ({
  name: 'Welcome',
  subject: 'Welcome aboard',
  previewText: 'We are glad you are here',
  bodyDoc: docFromText('Hello from the library'),
  ...overrides,
});

interface Calls {
  copies: Array<{ id: string; body: Record<string, unknown> }>;
  library: number;
}

function open(options: EmailServerOptions = {}, designs: LibraryDesign[] = [welcome, sale], overrides: Record<string, Handler> = {}, path = '/content-studio/email/start') {
  const calls: Calls = { copies: [], library: 0 };
  const copy = (id: string): Handler => (call: RecordedCall) => {
    calls.copies.push({ id, body: JSON.parse(String(call.init.body)) as Record<string, unknown> });
    return jsonResponse(200, id === 'd2' ? copyOf({ name: 'Sale', subject: 'Big sale', bodyDoc: docFromText('Sale text') }) : copyOf());
  };
  const server = emailServer(options, {
    'GET /v1/email/library': () => {
      calls.library += 1;
      return jsonResponse(200, designs);
    },
    'POST /v1/email/library/d1/copy': copy('d1'),
    'POST /v1/email/library/d2/copy': copy('d2'),
    ...overrides,
  });
  return renderApp(path, server.routes).then((view) => ({ ...view, server, calls }));
}

// The first page of a file is loaded lazily, which can take longer than a second on a busy machine.
const ready = () => screen.findByRole('heading', { level: 1, name: 'Choose a template' }, { timeout: 5000 });
const grid = () => screen.getByRole('list', { name: /Ready-made designs|My templates/ });
const cardOf = (name: string) => screen.getByRole('heading', { level: 2, name }).closest('li') as HTMLElement;

describe('choosing where a new email template starts', () => {
  it('shows a blank card and every published design, with what each is for and its subject', async () => {
    const { calls } = await open();
    await ready();

    expect(calls.library).toBe(1);
    const cards = within(grid()).getAllByRole('listitem');
    expect(cards.map((card) => within(card).getByRole('heading', { level: 2 }).textContent)).toEqual(['Blank email', 'Welcome', 'Sale']);
    const card = within(cardOf('Welcome'));
    expect(card.getByText('A friendly hello for new customers')).toBeTruthy();
    expect(card.getByText('Subject: Welcome aboard')).toBeTruthy();
    expect(document.title).toBe('Choose a template · Platform');
  });

  it('copies the design into the product or client and opens the editor on it, saving nothing', async () => {
    const { calls, server } = await open();
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));

    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });
    expect(calls.copies).toEqual([{ id: 'd1', body: { workspaceId: 'w1' } }]);
    expect(location()).toBe('/content-studio/email/new?workspace=w1');
    expect((screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement).value).toBe('Welcome');
    expect((screen.getByRole('textbox', { name: /^Subject/ }) as HTMLInputElement).value).toBe('Welcome aboard');
    expect(screen.queryByRole('textbox', { name: /Preview text/ })).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('Hello from the library');
    // Nothing was saved: the template is made by the editor's own Save.
    expect(server.requests.filter((line) => line.startsWith('POST /v1/email/templates'))).toEqual([]);
  });

  it('saves what the person then writes as an ordinary new template', async () => {
    const { server } = await open();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Use Sale' }));
    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });

    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Sale text, edited' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Template actions' })).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(server.bodies.some((entry) => entry.route === 'POST /v1/email/templates')).toBe(true));
    const sent = server.bodies.find((entry) => entry.route === 'POST /v1/email/templates')!.body;
    expect(sent).toMatchObject({ workspaceId: 'w1', name: 'Sale', subject: 'Big sale' });
  });

  it('starts from blank with an empty editor, and no request for a design', async () => {
    const { calls } = await open();
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Start from blank' }));

    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });
    expect((screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('');
    expect(calls.copies).toEqual([]);
  });

  it('shows the organizations own templates for the product or client, and copies one as "Copy of ..."', async () => {
    const { calls } = await open({ templates: [emailTemplate('e1', { name: 'News', subject: 'The news', bodyDoc: docFromText('News text'), bodyText: 'News text' })] });
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'My templates' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'News' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use News' }));

    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });
    expect((screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement).value).toBe('Copy of News');
    expect((screen.getByRole('textbox', { name: /^Subject/ }) as HTMLInputElement).value).toBe('The news');
    expect((screen.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement).value).toBe('News text');
    expect(calls.copies).toEqual([]);
  });

  it('says so when the organization has no templates of its own yet', async () => {
    await open();
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'My templates' }));

    expect(await screen.findByText(/no saved email templates for this/)).toBeTruthy();
  });

  it('asks which product or client when there are several, and copies into the one chosen', async () => {
    const { calls, server } = await open({
      workspaces: [
        { id: 'w1', name: 'Main', createdAt: '2026-03-05T10:30:00Z' },
        { id: 'w2', name: 'Beta', createdAt: '2026-03-06T10:30:00Z' },
      ],
      templates: [emailTemplate('e1', { workspaceId: 'w1', name: 'Main news' }), emailTemplate('e2', { workspaceId: 'w2', name: 'Beta news' })],
    });
    await ready();

    fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'w2' } });
    fireEvent.click(screen.getByRole('button', { name: 'My templates' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Beta news' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Main news' })).toBeNull();
    expect(server.requests.some((line) => line.includes('/v1/email/templates?workspaceId=w2'))).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Ready-made' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));
    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });

    expect(calls.copies).toEqual([{ id: 'd1', body: { workspaceId: 'w2' } }]);
    expect(location()).toBe('/content-studio/email/new?workspace=w2');
  });

  it('keeps the product or client from the address', async () => {
    const { calls } = await open(
      { workspaces: [{ id: 'w1', name: 'Main', createdAt: 'x' }, { id: 'w2', name: 'Beta', createdAt: 'x' }] },
      [welcome],
      {},
      '/content-studio/email/start?workspace=w2',
    );
    await ready();

    expect((screen.getByLabelText('Product') as HTMLSelectElement).value).toBe('w2');
    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));
    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });
    expect(calls.copies[0]?.body).toEqual({ workspaceId: 'w2' });
  });

  it('previews a design in a sandboxed frame of its own', async () => {
    await open();
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Preview Welcome' }));

    const frame = (await screen.findByTitle('Email preview')) as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('/v1/email/library/d1/preview');
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(within(screen.getByRole('dialog')).getByText('Subject: Welcome aboard')).toBeTruthy();
  });

  it('previews one of the organizations own templates from its own address', async () => {
    await open({ templates: [emailTemplate('e1', { name: 'News' })] });
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'My templates' }));
    await screen.findByRole('heading', { level: 2, name: 'News' });

    fireEvent.click(screen.getByRole('button', { name: 'Preview News' }));

    expect((await screen.findByTitle('Email preview')).getAttribute('src')).toBe('/v1/email/templates/e1/preview');
  });

  it('says why a copy failed, stays on the gallery, and lets the person try again', async () => {
    let fail = true;
    await open({}, [welcome], {
      'POST /v1/email/library/d1/copy': () =>
        fail ? jsonResponse(409, { code: 'library_picture_missing', detail: 'x' }) : jsonResponse(200, copyOf()),
    });
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));

    expect((await screen.findByRole('alert')).textContent).toBe('This design needs a picture that is not available. Ask the platform administrator.');
    expect(location()).toBe('/content-studio/email/start');
    expect((screen.getByRole('button', { name: 'Use Welcome' }) as HTMLButtonElement).disabled).toBe(false);

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));
    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });
  });

  it('says so when a design was hidden or deleted while the person looked', async () => {
    await open({}, [welcome], { 'POST /v1/email/library/d1/copy': () => jsonResponse(404, { code: 'library_template_not_found', detail: 'x' }) });
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));

    expect((await screen.findByRole('alert')).textContent).toMatch(/no longer available/);
  });

  it('offers nothing to copy while Email is not enabled, and says why; blank is off too', async () => {
    const { calls } = await open({ emailEnabled: false });
    await ready();

    expect(screen.getByText(/Email is not enabled for your organization/)).toBeTruthy();
    for (const name of ['Start from blank', 'Use Welcome', 'Use Sale']) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled, name).toBe(true);
    }
    expect(calls.copies).toEqual([]);
  });

  it('says so when no design has been added yet, and blank still works', async () => {
    await open({}, []);
    await ready();

    expect(screen.getByText(/No ready-made designs have been added yet/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Start from blank' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows an error with Try again when the designs cannot be loaded', async () => {
    let fail = true;
    const { calls } = await open({}, [welcome], {
      'GET /v1/email/library': () => (fail ? jsonResponse(500, { code: 'x' }) : jsonResponse(200, [welcome])),
    });

    expect(await screen.findByText('The designs could not be loaded.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await ready();
    expect(calls.library).toBe(0);
    expect(screen.getByRole('heading', { level: 2, name: 'Welcome' })).toBeTruthy();
  });

  it('is never drawn, and asks the library for nothing, without emailtemplates.manage', async () => {
    const { calls } = await open({ permissions: [PERMISSIONS.dashboardView, PERMISSIONS.contentStudioView, PERMISSIONS.emailTemplatesView] });

    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(calls.library).toBe(0);
  });

  it('leads back to the email templates', async () => {
    await open();
    await ready();

    expect(screen.getByRole('link', { name: /Back to email templates/ }).getAttribute('href')).toBe('/content-studio?type=email_template');
  });
});

describe('the editor that a chosen design opens', () => {
  const withPicture = (): RichDoc => ({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
      { type: 'emailImage', attrs: { imageId: '44444444-4444-4444-4444-444444444444', alt: '', size: 'medium', textAlign: null } },
    ],
  });

  it('cannot move to another product or client once pictures were copied into the first', async () => {
    const workspaces = [
      { id: 'w1', name: 'Main', createdAt: 'x' },
      { id: 'w2', name: 'Beta', createdAt: 'x' },
    ];
    await open({ workspaces }, [welcome], { 'POST /v1/email/library/d1/copy': () => jsonResponse(200, copyOf({ bodyDoc: withPicture() })) });
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));
    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });

    const select = screen.getByLabelText('Product') as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    expect(select.getAttribute('title')).toMatch(/Remove them to choose another/);
  });

  it('may still choose another product or client when the design has no pictures', async () => {
    const workspaces = [
      { id: 'w1', name: 'Main', createdAt: 'x' },
      { id: 'w2', name: 'Beta', createdAt: 'x' },
    ];
    await open({ workspaces }, [welcome]);
    await ready();

    fireEvent.click(screen.getByRole('button', { name: 'Use Welcome' }));
    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });

    expect((screen.getByLabelText('Product') as HTMLSelectElement).disabled).toBe(false);
  });

  it('is what a reload shows when it is opened without a choice: an empty email', async () => {
    await open({}, [welcome], {}, '/content-studio/email/new?workspace=w1');

    await screen.findByRole('heading', { level: 1, name: 'New Email Template' });
    expect((screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement).value).toBe('');
  });
});
