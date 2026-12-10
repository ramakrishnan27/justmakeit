import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveLibraryBody, SiteLibraryListItem, SiteLibraryTemplate } from '@/api/emailLibrary';
import { blankLayout } from '@/features/admin/designStudio/studioModel';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { pictureDoc } from '@/lib/emailLibrary';
import { adminApp } from '@/navigation/apps';
import { fakeEditor, resetFakeEditor } from '@/test/designSdk';
import { jsonResponse, requestLine, type Handler, type RecordedCall } from '@/test/helpers';
import { adminDashboardItem, adminServer, renderApp } from '@/test/renderApp';

// The canvas library draws to a <canvas>, which jsdom cannot; a stand-in keeps the design as data and speaks the same few words.
vi.mock('@/features/admin/designStudio/sdk', async () => (await import('@/test/designSdk')).sdkModule());

beforeEach(() => {
  resetFakeEditor();
});

const emailItem = { id: 'a6', pageKey: 'email-templates', label: 'Email templates', icon: 'mail', path: '/admin/email-templates' };
const location = () => screen.getByTestId('location').textContent;

const listItem = (id: string, overrides: Partial<SiteLibraryListItem> = {}): SiteLibraryListItem => ({
  id,
  name: `Design ${id}`,
  description: `About ${id}`,
  subject: `Subject ${id}`,
  previewText: '',
  isPublished: true,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-02T10:00:00Z',
  ...overrides,
});

const full = (id: string, overrides: Partial<SiteLibraryTemplate> = {}): SiteLibraryTemplate => ({
  ...listItem(id),
  bodyDoc: docFromText(`Body of ${id}`),
  bodyText: `Body of ${id}`,
  ...overrides,
});

interface Library {
  designs: SiteLibraryTemplate[];
  requests: string[];
  bodies: Array<{ route: string; body: Record<string, unknown> }>;
  /** The canvas of each design as the server holds it. */
  layouts: Record<string, Layout | null>;
}

/** The library endpoints as the server answers them: it keeps the designs in memory, with the version check and the unique name. */
function libraryHandler(designs: SiteLibraryTemplate[], layouts: Record<string, Layout | null> = {}) {
  const library: Library = { designs, requests: [], bodies: [], layouts: { ...layouts } };
  let counter = 0;
  const stamp = () => `2026-12-09T10:00:${String((counter += 1)).padStart(2, '0')}Z`;
  const read = (call: RecordedCall) => {
    library.requests.push(requestLine(call));
    if (typeof call.init.body !== 'string') {
      return {} as Record<string, unknown>;
    }
    const body = JSON.parse(call.init.body) as Record<string, unknown>;
    library.bodies.push({ route: requestLine(call), body });
    return body;
  };
  const idOf = (call: RecordedCall) => call.path.split('/')[4]!.split('?')[0]!;
  const find = (call: RecordedCall) => designs.find((design) => design.id === idOf(call));
  const missing = () => jsonResponse(404, { code: 'library_template_not_found' });

  const handle = (key: string, call: RecordedCall): Response => {
    if (key === 'POST /v1/site/email-library/images') {
      read(call);
      return jsonResponse(201, { id: 'pic-1', contentType: 'image/png', size: 100 });
    }
    if (/^GET \/v1\/site\/email-library\/[^/]+\/layout$/.test(key)) {
      read(call);
      const found = find(call);
      return found ? jsonResponse(200, { layout: library.layouts[found.id] ?? null }) : missing();
    }
    if (/^PUT \/v1\/site\/email-library\/[^/]+\/layout$/.test(key)) {
      const body = read(call) as { layout: Layout };
      const found = find(call);
      if (!found) {
        return missing();
      }
      library.layouts[found.id] = body.layout;
      return new Response(null, { status: 204 });
    }
    if (key === 'GET /v1/site/email-library') {
      read(call);
      return jsonResponse(200, designs.map(({ bodyDoc: _d, bodyText: _t, ...item }) => item));
    }
    if (/^GET \/v1\/site\/email-library\/[^/]+$/.test(key)) {
      read(call);
      const found = find(call);
      return found ? jsonResponse(200, found) : missing();
    }
    if (key === 'POST /v1/site/email-library') {
      const body = read(call) as unknown as SaveLibraryBody;
      if (designs.some((design) => design.name.toLowerCase() === body.name.toLowerCase())) {
        return jsonResponse(409, { code: 'library_template_exists' });
      }
      const at = stamp();
      const created = full(`new-${counter}`, {
        name: body.name,
        description: body.description,
        subject: body.subject || body.name,
        previewText: body.previewText ?? '',
        bodyDoc: body.bodyDoc!,
        bodyText: plainText(body.bodyDoc!),
        isPublished: body.isPublished ?? true,
        createdAt: at,
        updatedAt: at,
      });
      designs.unshift(created);
      return jsonResponse(201, created);
    }
    if (/^PUT \/v1\/site\/email-library\/[^/]+\/published$/.test(key)) {
      const body = read(call);
      const found = find(call);
      if (!found) {
        return missing();
      }
      found.isPublished = body.isPublished === true;
      return new Response(null, { status: 204 });
    }
    if (/^PUT \/v1\/site\/email-library\/[^/]+$/.test(key)) {
      const body = read(call) as unknown as SaveLibraryBody;
      const found = find(call);
      if (!found) {
        return missing();
      }
      if (body.expectedUpdatedAt !== found.updatedAt) {
        return jsonResponse(409, { code: 'library_template_changed' });
      }
      Object.assign(found, {
        name: body.name,
        description: body.description,
        subject: body.subject || body.name,
        previewText: body.previewText ?? '',
        bodyDoc: body.bodyDoc!,
        bodyText: plainText(body.bodyDoc!),
        updatedAt: stamp(),
      });
      return jsonResponse(200, found);
    }
    if (/^DELETE \/v1\/site\/email-library\/[^/]+$/.test(key)) {
      read(call);
      const found = find(call);
      if (!found) {
        return missing();
      }
      designs.splice(designs.indexOf(found), 1);
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 404 });
  };

  return { library, handle };
}

function open(path: string, initial: SiteLibraryTemplate[] = [], overrides: Record<string, Handler> = {}, layouts: Record<string, Layout | null> = {}) {
  const base = adminServer({ items: [adminDashboardItem, emailItem] });
  const { library, handle } = libraryHandler([...initial], layouts);
  const routes = new Proxy(base, {
    get(target, key) {
      if (typeof key === 'string' && Object.hasOwn(overrides, key)) {
        return overrides[key];
      }
      if (typeof key === 'string' && key.includes('/v1/site/email-library')) {
        return (call: RecordedCall) => handle(key, call);
      }
      return target[key as string];
    },
  });
  return renderApp(path, routes, adminApp).then((view) => ({ ...view, library }));
}

// The first page of a file is loaded lazily, which can take longer than a second on a busy machine.
const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name }, { timeout: 5000 });
const cardOf = (name: string) => screen.getByRole('heading', { level: 2, name }).closest('li') as HTMLElement;
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const actions = () => within(screen.getByRole('group', { name: 'Design actions' }));
const save = () => fireEvent.click(actions().getByRole('button', { name: 'Save' }));

describe('the Email templates page of the Site admin', () => {
  it('lists every design with whether members see it, what it is for and its subject', async () => {
    await open('/admin/email-templates', [full('d1'), full('d2', { isPublished: false })]);
    await heading('Email templates');

    const list = await screen.findByRole('list', { name: 'Designs' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(cardOf('Design d1')).getByText('Published')).toBeTruthy();
    expect(within(cardOf('Design d2')).getByText('Hidden')).toBeTruthy();
    expect(within(cardOf('Design d1')).getByText('About d1')).toBeTruthy();
    expect(within(cardOf('Design d1')).getByText('Subject: Subject d1')).toBeTruthy();
    expect(document.title).toBe('Email templates · Site admin');
  });

  it('leaves out the subject on a card when it is only the design\'s name', async () => {
    await open('/admin/email-templates', [full('d1', { subject: 'Design d1' }), full('d2')]);
    await heading('Email templates');
    await screen.findByRole('list', { name: 'Designs' });

    expect(within(cardOf('Design d1')).queryByText(/^Subject:/)).toBeNull();
    expect(within(cardOf('Design d2')).getByText('Subject: Subject d2')).toBeTruthy();
  });

  it('links to a new design and to the editor of each', async () => {
    await open('/admin/email-templates', [full('d1')]);
    await heading('Email templates');

    expect(screen.getByRole('link', { name: 'New design' }).getAttribute('href')).toBe('/admin/email-templates/new');
    expect((await screen.findByRole('link', { name: 'Edit Design d1' })).getAttribute('href')).toBe('/admin/email-templates/d1');
  });

  it('says so when there are no designs yet', async () => {
    await open('/admin/email-templates');
    expect(await screen.findByText(/No designs yet/)).toBeTruthy();
  });

  it('hides a design from the members, and shows it again', async () => {
    const { library } = await open('/admin/email-templates', [full('d1')]);
    await screen.findByRole('list', { name: 'Designs' });

    fireEvent.click(screen.getByRole('button', { name: 'Hide Design d1' }));

    expect(await screen.findByText('“Design d1” is now hidden from members.')).toBeTruthy();
    expect(library.bodies.at(-1)).toEqual({ route: 'PUT /v1/site/email-library/d1/published', body: { isPublished: false } });
    expect(within(cardOf('Design d1')).getByText('Hidden')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Show Design d1' }));
    expect(await screen.findByText('“Design d1” is now shown to members.')).toBeTruthy();
    expect(within(cardOf('Design d1')).getByText('Published')).toBeTruthy();
  });

  it('tells the person when hiding failed, and changes nothing on the card', async () => {
    await open('/admin/email-templates', [full('d1')], {
      'PUT /v1/site/email-library/d1/published': jsonResponse(403, { code: 'not_site_admin' }),
    });
    await screen.findByRole('list', { name: 'Designs' });

    fireEvent.click(screen.getByRole('button', { name: 'Hide Design d1' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Only the platform administrator can change the designs.');
    expect(within(cardOf('Design d1')).getByText('Published')).toBeTruthy();
  });

  it('asks before deleting, then removes the design from the list', async () => {
    const { library } = await open('/admin/email-templates', [full('d1'), full('d2')]);
    await screen.findByRole('list', { name: 'Designs' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Design d1' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Templates people already made from it are not changed/)).toBeTruthy();
    expect(library.requests).not.toContain('DELETE /v1/site/email-library/d1');
    fireEvent.click(dialog.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: 'Design d1' })).toBeNull());
    expect(library.requests).toContain('DELETE /v1/site/email-library/d1');
    expect(screen.getByRole('heading', { level: 2, name: 'Design d2' })).toBeTruthy();
    expect(screen.getByText('“Design d1” was deleted.')).toBeTruthy();
  });

  it('keeps the design and says why when a delete is refused', async () => {
    await open('/admin/email-templates', [full('d1')], { 'DELETE /v1/site/email-library/d1': jsonResponse(404, { code: 'library_template_not_found' }) });
    await screen.findByRole('list', { name: 'Designs' });

    fireEvent.click(screen.getByRole('button', { name: 'Delete Design d1' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));

    expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toMatch(/no longer available/);
    expect(screen.getByRole('heading', { level: 2, name: 'Design d1' })).toBeTruthy();
  });

  it('previews a design, hidden or not, in a sandboxed frame of its own', async () => {
    await open('/admin/email-templates', [full('d2', { isPublished: false })]);
    await screen.findByRole('list', { name: 'Designs' });

    fireEvent.click(screen.getByRole('button', { name: 'Preview Design d2' }));

    const frame = (await screen.findByTitle('Email preview')) as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe('/v1/site/email-library/d2/preview');
    expect(frame.getAttribute('sandbox')).toBe('');
  });

  it('shows an error with Try again when the designs cannot be loaded', async () => {
    let fail = true;
    await open('/admin/email-templates', [full('d1')], {
      'GET /v1/site/email-library': () => (fail ? jsonResponse(500, { code: 'x' }) : jsonResponse(200, [listItem('d1')])),
    });

    expect(await screen.findByText('The designs could not be loaded.')).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { level: 2, name: 'Design d1' })).toBeTruthy();
  });

  it('is a link in the menu once the server lists it', async () => {
    await open('/admin/email-templates');
    await heading('Email templates');

    const menu = screen.getAllByRole('navigation')[0]!;
    expect(within(menu).getByRole('link', { name: 'Email templates' }).getAttribute('href')).toBe('/admin/email-templates');
  });
});

const typeName = (value: string) => fireEvent.change(screen.getByLabelText('Name'), { target: { value } });
/** Presses the studio's own button for body text, which is what a person does to change the canvas. */
function addBodyText() {
  fireEvent.click(screen.getByRole('tab', { name: 'Text' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add body text' }));
}
const requests = (library: Library, start: string) => library.requests.filter((line) => line.startsWith(start));

describe('drawing a new design', () => {
  it('has no subject, no preview text and no message: the design is drawn, and the subject is the design\'s name', async () => {
    await open('/admin/email-templates/new');
    await heading('New design');

    expect(screen.queryByLabelText('Subject')).toBeNull();
    expect(screen.queryByLabelText(/Preview text/)).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    for (const name of ['Templates', 'Elements', 'Text', 'Uploads', 'Background']) {
      expect(screen.getByRole('tab', { name })).toBeTruthy();
    }
    expect(screen.getByTestId('design-canvas')).toBeTruthy();
  });

  it('needs a name, and then something on the canvas, and sends nothing without them', async () => {
    const { library } = await open('/admin/email-templates/new');
    await heading('New design');

    save();
    expect((await screen.findAllByRole('alert')).map((node) => node.textContent)).toEqual(
      expect.arrayContaining(['Fill in what is marked below.', 'Name is required.']),
    );

    typeName('Welcome');
    save();
    expect(await screen.findByText('Add something to the canvas before saving.')).toBeTruthy();

    expect(library.requests.filter((line) => line.startsWith('POST') || line.startsWith('PUT'))).toEqual([]);
  });

  it('keeps the picture, then the design, then the canvas, in that order, and opens the saved design', async () => {
    const { library } = await open('/admin/email-templates/new');
    await heading('New design');
    typeName('Welcome');
    type(/What it is for/, 'A hello');
    fakeEditor.current.drawText('Hello there');

    save();

    await waitFor(() => expect(location()).toBe('/admin/email-templates/new-1'));
    expect(library.requests.filter((line) => /^(POST|PUT)/.test(line))).toEqual([
      'POST /v1/site/email-library/images',
      'POST /v1/site/email-library',
      'PUT /v1/site/email-library/new-1/layout',
    ]);
    const created = library.bodies.find((entry) => entry.route === 'POST /v1/site/email-library')!.body;
    expect(created).toEqual({
      name: 'Welcome',
      description: 'A hello',
      bodyDoc: pictureDoc('pic-1', 'Welcome'),
      isPublished: true,
    });
    expect(created).not.toHaveProperty('subject');
    expect(created).not.toHaveProperty('previewText');
    const layout = library.layouts['new-1']!;
    expect(layout.objects.some((object) => object.type === 'StaticText')).toBe(true);
    expect(await screen.findByText('Design saved.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Edit design' })).toBeTruthy();
  });

  it('puts the canvas it saved back on the screen, from the server, once it is opened at its own address', async () => {
    const { library } = await open('/admin/email-templates/new');
    await heading('New design');
    typeName('Welcome');
    fakeEditor.current.drawText('Hello there');

    save();

    await waitFor(() => expect(location()).toBe('/admin/email-templates/new-1'));
    await waitFor(() => expect(library.requests).toContain('GET /v1/site/email-library/new-1/layout'));
    await waitFor(() => expect(JSON.stringify(fakeEditor.current.imported.at(-1))).toContain('Hello there'));
  });

  it('may be saved hidden', async () => {
    const { library } = await open('/admin/email-templates/new');
    await heading('New design');
    typeName('Welcome');
    fakeEditor.current.drawText();

    fireEvent.click(screen.getByRole('checkbox', { name: /Show it to members/ }));
    save();

    await waitFor(() => expect(location()).toBe('/admin/email-templates/new-1'));
    expect(library.bodies.find((entry) => entry.route === 'POST /v1/site/email-library')!.body.isPublished).toBe(false);
  });

  it('says that the name is taken, and stays on the form', async () => {
    await open('/admin/email-templates/new', [full('d1', { name: 'Welcome' })]);
    await heading('New design');
    typeName('welcome');
    fakeEditor.current.drawText();

    save();

    expect((await screen.findAllByRole('alert'))[0]?.textContent).toBe('There is already a design with that name.');
    expect(location()).toBe('/admin/email-templates/new');
  });

  it('says so, and saves nothing, when the design is too heavy to send as one picture', async () => {
    class LoadedImage {
      width = 1104;
      height = 1500;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', LoadedImage);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const { library } = await open('/admin/email-templates/new');
      await heading('New design');
      typeName('Heavy');
      fakeEditor.current.drawText();
      fakeEditor.current.png = `data:image/png;base64,${'A'.repeat(1_500_000)}`;

      save();

      expect(await screen.findByText(/too detailed to send as one picture/)).toBeTruthy();
      expect(library.requests.filter((line) => line.startsWith('POST') || line.startsWith('PUT'))).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it('says so when the library refuses the picture, and does not save the design', async () => {
    const { library } = await open('/admin/email-templates/new', [], {
      'POST /v1/site/email-library/images': jsonResponse(400, { code: 'validation_failed', errors: { file: ['The picture is not a PNG, JPEG or GIF.'] } }),
    });
    await heading('New design');
    typeName('Welcome');
    fakeEditor.current.drawText();

    save();

    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0));
    expect(library.requests).not.toContain('POST /v1/site/email-library');
    expect(location()).toBe('/admin/email-templates/new');
  });

  it('keeps a design that has not been saved from being left by accident', async () => {
    await open('/admin/email-templates/new');
    await heading('New design');

    typeName('Half done');
    fireEvent.click(screen.getByRole('link', { name: /Back to email templates/ }));

    expect(within(await screen.findByRole('dialog')).getByText(/changes that are not saved/)).toBeTruthy();
    expect(location()).toBe('/admin/email-templates/new');
  });
});

describe('editing a design', () => {
  const drawn = (): Layout => {
    const layout = blankLayout(1200);
    layout.objects.push(
      { type: 'StaticText', metadata: { text: 'Saved words', fontSize: 60, fill: '#1a1d21' } },
      { type: 'StaticImage', metadata: { src: `${window.location.origin}/v1/site/email-library/images/p1` } },
    );
    return layout;
  };

  it('loads the design and its canvas, with the pictures as paths of this site, and shows the details', async () => {
    await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');

    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Design d1');
    expect((screen.getByLabelText(/What it is for/) as HTMLInputElement).value).toBe('About d1');
    expect(screen.queryByLabelText('Subject')).toBeNull();
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));
    const imported = fakeEditor.current.imported[0]!;
    expect(imported.frame.height).toBe(1200);
    expect(JSON.stringify(imported)).toContain('Saved words');
    expect(imported.objects.at(-1)!.metadata).toEqual({ src: '/v1/site/email-library/images/p1' });
  });

  it('says so when the design was written before the canvas existed', async () => {
    await open('/admin/email-templates/d1', [full('d1')]);
    await heading('Edit design');

    expect(screen.getByText(/written with the text editor, so the canvas opens empty/)).toBeTruthy();
  });

  it('has no hide or show switch once it exists: that is done from the list', async () => {
    await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');

    expect(screen.queryByRole('checkbox', { name: /Show it to members/ })).toBeNull();
  });

  it('saves a new name alone without drawing the picture again or touching the canvas', async () => {
    const { library } = await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');
    const before = full('d1').bodyDoc;

    typeName('Renamed');
    save();

    expect(await screen.findByText('Design saved.')).toBeTruthy();
    expect(requests(library, 'POST')).toEqual([]);
    expect(requests(library, 'PUT')).toEqual(['PUT /v1/site/email-library/d1']);
    expect(library.bodies.find((entry) => entry.route === 'PUT /v1/site/email-library/d1')!.body).toEqual({
      name: 'Renamed',
      description: 'About d1',
      bodyDoc: before,
      expectedUpdatedAt: '2026-12-02T10:00:00Z',
    });
    expect(fakeEditor.current.toPNG).not.toHaveBeenCalled();
  });

  it('draws a changed canvas again: a new picture, the design with its id, and the canvas', async () => {
    const { library } = await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));

    addBodyText();
    save();

    expect(await screen.findByText('Design saved.')).toBeTruthy();
    expect(library.requests.filter((line) => /^(POST|PUT)/.test(line))).toEqual([
      'POST /v1/site/email-library/images',
      'PUT /v1/site/email-library/d1',
      'PUT /v1/site/email-library/d1/layout',
    ]);
    expect(library.bodies.find((entry) => entry.route === 'PUT /v1/site/email-library/d1')!.body.bodyDoc).toEqual(pictureDoc('pic-1', 'Design d1'));
    expect(JSON.stringify(library.layouts.d1)).toContain('Write what you want to tell people here.');
    expect(JSON.stringify(library.layouts.d1)).toContain('Saved words');
  });

  it('is not unsaved any more once it is saved, so leaving is not questioned', async () => {
    await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');
    addBodyText();
    save();
    await screen.findByText('Design saved.');

    fireEvent.click(screen.getByRole('link', { name: /Back to email templates/ }));

    await waitFor(() => expect(location()).toBe('/admin/email-templates'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers to reload when somebody saved first, and then shows their version', async () => {
    const { library } = await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');
    library.designs[0]!.updatedAt = '2026-12-05T10:00:00Z';
    library.designs[0]!.name = 'Changed elsewhere';

    typeName('Mine');
    save();

    expect((await screen.findAllByRole('alert'))[0]?.textContent).toContain('This design was changed after you opened it. Reload it to see the latest version.');
    fireEvent.click(screen.getByRole('button', { name: 'Reload the latest version' }));

    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Changed elsewhere'));
  });

  it('says the design was saved when only its canvas could not be, and the next save goes on from the saved copy', async () => {
    let refuse = true;
    const { library } = await open('/admin/email-templates/d1', [full('d1')], {
      'PUT /v1/site/email-library/d1/layout': () => {
        if (refuse) {
          return jsonResponse(500, { code: 'x' });
        }
        library.requests.push('layout saved');
        return new Response(null, { status: 204 });
      },
    }, { d1: drawn() });
    await heading('Edit design');
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));

    addBodyText();
    save();
    expect(await screen.findByText('The design was saved, but its canvas could not be kept for editing. Press Save again.')).toBeTruthy();
    const firstSave = library.bodies.filter((entry) => entry.route === 'PUT /v1/site/email-library/d1');
    expect(firstSave).toHaveLength(1);

    const writtenByTheFirst = library.designs[0]!.updatedAt;
    expect(writtenByTheFirst).not.toBe('2026-12-02T10:00:00Z');

    refuse = false;
    save();

    await screen.findByText('Design saved.');
    const saves = library.bodies.filter((entry) => entry.route === 'PUT /v1/site/email-library/d1');
    expect(saves).toHaveLength(2);
    // the second names the version the first one wrote, so it is not taken for somebody else's change
    expect(saves[1]!.body.expectedUpdatedAt).toBe(writtenByTheFirst);
    expect(library.requests).toContain('layout saved');
  });

  it('previews what is saved at once, and saves a changed design before it previews it', async () => {
    const { library } = await open('/admin/email-templates/d1', [full('d1')], {}, { d1: drawn() });
    await heading('Edit design');

    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));
    expect((await screen.findByTitle('Email preview')).getAttribute('src')).toBe('/v1/site/email-library/d1/preview');
    expect(requests(library, 'PUT')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    typeName('Edited');
    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));

    await screen.findByTitle('Email preview');
    expect(library.requests.filter((line) => line === 'PUT /v1/site/email-library/d1')).toHaveLength(1);
  });

  it('says so when the design is gone', async () => {
    await open('/admin/email-templates/zzz');

    expect(await screen.findByText('That design was not found. It may have been deleted.')).toBeTruthy();
  });

  it('leads back to the list', async () => {
    await open('/admin/email-templates/d1', [full('d1')]);
    await heading('Edit design');

    expect(screen.getByRole('link', { name: /Back to email templates/ }).getAttribute('href')).toBe('/admin/email-templates');
  });
});
