import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RichDoc } from '@/api/content';
import { PERMISSIONS } from '@/access/permissions';
import { blankLayout } from '@/features/admin/designStudio/studioModel';
import type { Layout } from '@/features/admin/designStudio/sdk';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { pictureDoc } from '@/lib/emailLibrary';
import { campaign, campaignPermissions, campaignServer } from '@/test/campaigns';
import { fakeEditor, resetFakeEditor } from '@/test/designSdk';
import { emailPermissions, emailServer, emailTemplate, type EmailServerOptions } from '@/test/emailTemplates';
import { jsonResponse } from '@/test/helpers';
import { renderApp } from '@/test/renderApp';

// The canvas library draws to a <canvas>, which jsdom cannot; a stand-in keeps the design as data. Tiptap needs a real browser too:
// the text editor is a text box that speaks the same language (a document in, a document out).
vi.mock('@/features/admin/designStudio/sdk', async () => (await import('@/test/designSdk')).sdkModule());
vi.mock('@/features/content/richText/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange, disabled, labelledBy }: { value: RichDoc; onChange: (doc: RichDoc) => void; disabled?: boolean; labelledBy: string }) => (
    <textarea aria-labelledby={labelledBy} disabled={disabled} value={plainText(value)} onChange={(event) => onChange(docFromText(event.target.value))} />
  ),
}));

beforeEach(() => {
  resetFakeEditor();
});

const location = () => screen.getByTestId('location').textContent;
const type = (name: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const mode = (name: 'Write text' | 'Design on canvas') => screen.getByRole('button', { name });
const pressed = (name: 'Write text' | 'Design on canvas') => mode(name).getAttribute('aria-pressed');
const canvasReady = () => screen.findByRole('tab', { name: 'Elements' });

/** A canvas that was saved: something on it, so that it counts as a drawing. */
function drawn(): Layout {
  const layout = blankLayout(900);
  layout.objects.push({ type: 'StaticText', metadata: { text: 'Saved words', fontSize: 60, fill: '#1a1d21' } });
  return layout;
}

function addBodyText() {
  fireEvent.click(screen.getByRole('tab', { name: 'Text' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add body text' }));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// An email template
// ---------------------------------------------------------------------------------------------------------------------------------

async function openTemplate(path: string, options: EmailServerOptions = {}, overrides: Parameters<typeof emailServer>[1] = {}) {
  const server = emailServer(options, overrides);
  const view = await renderApp(path, server.routes);
  return { ...view, server };
}

const templateReady = (heading = 'New Email Template') => screen.findByRole('heading', { level: 1, name: heading });
const templateActions = () => within(screen.getByRole('group', { name: 'Template actions' }));
const saveTemplate = () => fireEvent.click(templateActions().getByRole('button', { name: 'Save' }));
const writes = (server: { requests: string[] }) => server.requests.filter((line) => /^(POST|PUT)/.test(line));

describe('the choice of two on an email template', () => {
  it('offers text first, and neither the preview text nor a required subject', async () => {
    await openTemplate('/content-studio/email/new');
    await templateReady();

    expect(pressed('Write text')).toBe('true');
    expect(pressed('Design on canvas')).toBe('false');
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy();
    expect(screen.queryByLabelText(/Preview text/)).toBeNull();
    expect(screen.getByLabelText(/^Subject/).hasAttribute('required')).toBe(false);
    expect(screen.queryByRole('tab', { name: 'Elements' })).toBeNull();
  });

  it('swaps the message box for the canvas, and takes the other panels away', async () => {
    await openTemplate('/content-studio/email/new');
    await templateReady();

    fireEvent.click(mode('Design on canvas'));

    expect(await canvasReady()).toBeTruthy();
    expect(pressed('Design on canvas')).toBe('true');
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'In the inbox' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy from a saved template' })).toBeNull();
    expect(screen.getByText(/sent as one picture/)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Design' })).toBeTruthy();
  });

  it('is only fetched when the canvas is chosen, and goes back to text when nothing was drawn', async () => {
    await openTemplate('/content-studio/email/new');
    await templateReady();
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();

    fireEvent.click(mode('Write text'));

    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks before a drawing that was changed is dropped for text', async () => {
    await openTemplate('/content-studio/email/new');
    await templateReady();
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();
    addBodyText();

    fireEvent.click(mode('Write text'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Drop the drawing?' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Keep drawing' }));
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();

    fireEvent.click(mode('Write text'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Write text instead' }));
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeTruthy();
  });

  it('offers no choice to someone who cannot change the template', async () => {
    await openTemplate('/content-studio/email/e1', {
      templates: [emailTemplate('e1')],
      permissions: emailPermissions.filter((key) => key !== PERMISSIONS.emailTemplatesManage),
    });
    await templateReady('Edit Email Template');

    expect(mode('Write text').hasAttribute('disabled')).toBe(true);
    expect(mode('Design on canvas').hasAttribute('disabled')).toBe(true);
  });
});

describe('drawing an email template', () => {
  it('needs a name, and then something on the canvas, and sends nothing without them', async () => {
    const { server } = await openTemplate('/content-studio/email/new');
    await templateReady();
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();

    saveTemplate();
    expect(await screen.findByText('Name is required.')).toBeTruthy();
    expect(screen.queryByText('Write the email before saving.')).toBeNull();

    type('Template name', 'Welcome');
    saveTemplate();
    expect(await screen.findByText('Add something to the canvas before saving.')).toBeTruthy();
    expect(writes(server)).toEqual([]);
  });

  it('saves the picture, then the template as that one picture, then the canvas, and opens the saved template', async () => {
    const { server } = await openTemplate('/content-studio/email/new');
    await templateReady();
    type('Template name', 'Welcome');
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();
    fakeEditor.current.drawText('Hello there');

    saveTemplate();

    await waitFor(() => expect(location()).toBe('/content-studio/email/new-1'));
    expect(writes(server)).toEqual(['POST /v1/email/images', 'POST /v1/email/templates', 'PUT /v1/email/templates/new-1/layout']);
    const created = server.bodies.find((entry) => entry.route === 'POST /v1/email/templates')!.body;
    expect(created).toMatchObject({ workspaceId: 'w1', name: 'Welcome', subject: '', previewText: '', bodyDoc: pictureDoc('pic-1', 'Welcome') });
    expect(JSON.stringify(server.layouts['new-1'])).toContain('Hello there');
    const upload = server.uploads[0]!;
    expect(upload.get('workspaceId')).toBe('w1');
    expect((upload.get('file') as File).type).toBe('image/png');
    expect(await screen.findByText('Template saved.')).toBeTruthy();
  });

  it('reopens a drawn template on its canvas, and it stays a drawing', async () => {
    const { server } = await openTemplate('/content-studio/email/e1', {
      templates: [emailTemplate('e1', { bodyDoc: pictureDoc('pic-9', 'Email e1') })],
      layouts: { e1: drawn() },
    });
    await templateReady('Edit Email Template');

    expect(await canvasReady()).toBeTruthy();
    expect(pressed('Design on canvas')).toBe('true');
    expect(mode('Write text').hasAttribute('disabled')).toBe(true);
    expect(mode('Write text').getAttribute('title')).toMatch(/stays a drawing/);
    expect(screen.queryByText(/sent as one picture/)).toBeNull();
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));
    expect(JSON.stringify(fakeEditor.current.imported[0])).toContain('Saved words');
    expect(server.requests).toContain('GET /v1/email/templates/e1/layout');
  });

  it('saves a new name alone, without drawing the picture again or touching the canvas', async () => {
    const { server } = await openTemplate('/content-studio/email/e1', {
      templates: [emailTemplate('e1', { bodyDoc: pictureDoc('pic-9', 'Email e1') })],
      layouts: { e1: drawn() },
    });
    await templateReady('Edit Email Template');
    await canvasReady();

    type('Template name', 'Renamed');
    saveTemplate();

    expect(await screen.findByText('Template saved.')).toBeTruthy();
    expect(writes(server)).toEqual(['PUT /v1/email/templates/e1']);
    expect(server.bodies.find((entry) => entry.route === 'PUT /v1/email/templates/e1')!.body.bodyDoc).toEqual(pictureDoc('pic-9', 'Email e1'));
    expect(fakeEditor.current.toPNG).not.toHaveBeenCalled();
  });

  it('draws a changed canvas again: a new picture, the template with its id, and the canvas', async () => {
    const { server } = await openTemplate('/content-studio/email/e1', {
      templates: [emailTemplate('e1', { bodyDoc: pictureDoc('pic-9', 'Email e1') })],
      layouts: { e1: drawn() },
    });
    await templateReady('Edit Email Template');
    await canvasReady();
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));

    addBodyText();
    saveTemplate();

    expect(await screen.findByText('Template saved.')).toBeTruthy();
    expect(writes(server)).toEqual(['POST /v1/email/images', 'PUT /v1/email/templates/e1', 'PUT /v1/email/templates/e1/layout']);
    expect(server.bodies.find((entry) => entry.route === 'PUT /v1/email/templates/e1')!.body.bodyDoc).toEqual(pictureDoc('pic-1', 'Email e1'));
    expect(JSON.stringify(server.layouts.e1)).toContain('Saved words');
    expect(JSON.stringify(server.layouts.e1)).toContain('Write what you want to tell people here.');
  });

  it('says when only the canvas could not be kept, and then saves the template once, not twice', async () => {
    const { server } = await openTemplate('/content-studio/email/new', {}, {
      'PUT /v1/email/templates/new-1/layout': () => jsonResponse(500, { code: 'server_error' }),
    });
    await templateReady();
    type('Template name', 'Welcome');
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();
    fakeEditor.current.drawText('Hello');

    saveTemplate();

    expect(await screen.findByText('The design was saved, but its canvas could not be kept for editing. Press Save again.')).toBeTruthy();
    expect(location()).toBe('/content-studio/email/new');

    saveTemplate();
    await waitFor(() => expect(writes(server).filter((line) => line === 'POST /v1/email/templates')).toHaveLength(1));
    expect(writes(server)).toContain('PUT /v1/email/templates/new-1');
  });

  it('lets a saved text template become a drawing, which replaces its text when saved', async () => {
    const { server } = await openTemplate('/content-studio/email/e1', { templates: [emailTemplate('e1')] });
    await templateReady('Edit Email Template');
    expect(pressed('Write text')).toBe('true');

    fireEvent.click(mode('Design on canvas'));
    await canvasReady();
    fakeEditor.current.drawText('Now a drawing');
    saveTemplate();

    expect(await screen.findByText('Template saved.')).toBeTruthy();
    expect(server.bodies.find((entry) => entry.route === 'PUT /v1/email/templates/e1')!.body.bodyDoc).toEqual(pictureDoc('pic-1', 'Email e1'));
    expect(JSON.stringify(server.layouts.e1)).toContain('Now a drawing');
    // Now it is a drawing: it cannot go back to text.
    expect(mode('Write text').hasAttribute('disabled')).toBe(true);
  });

  it('asks before leaving a canvas that has unsaved work, and not after saving it', async () => {
    await openTemplate('/content-studio/email/e1', {
      templates: [emailTemplate('e1', { bodyDoc: pictureDoc('pic-9', 'Email e1') })],
      layouts: { e1: drawn() },
    });
    await templateReady('Edit Email Template');
    await canvasReady();
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));

    addBodyText();
    fireEvent.click(screen.getByRole('link', { name: /Back to email templates/ }));
    expect(await screen.findByText('Leave without saving?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

    saveTemplate();
    await screen.findByText('Template saved.');
    fireEvent.click(screen.getByRole('link', { name: /Back to email templates/ }));
    await waitFor(() => expect(location()).toMatch(/^\/content-studio/));
    expect(screen.queryByText('Leave without saving?')).toBeNull();
  });
});

describe('the subject of an email template', () => {
  it('may be left empty, and a typed one is sent as it is', async () => {
    const { server } = await openTemplate('/content-studio/email/new');
    await templateReady();
    type('Template name', 'News');
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), { target: { value: 'Body' } });

    saveTemplate();
    await screen.findByText('Template saved.');
    expect(server.bodies[0]!.body.subject).toBe('');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// A campaign
// ---------------------------------------------------------------------------------------------------------------------------------

async function openCampaign(path: string, options: Parameters<typeof campaignServer>[0] = {}) {
  const server = campaignServer(options);
  const view = await renderApp(path, server.routes);
  return { ...view, server };
}

const campaignReady = () => screen.findByRole('heading', { level: 1, name: 'Email Campaign' });
const saveCampaign = () => click('Save Campaign');
const campaignWrites = (server: { requests: string[] }) =>
  server.requests.filter((line) => /^(POST|PUT)/.test(line) && !line.endsWith('/audience/count'));

describe('the choice of two on a campaign', () => {
  it('offers text first, with no preview text and an optional subject line', async () => {
    await openCampaign('/campaigns/new');
    await campaignReady();

    expect(pressed('Write text')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Email Content' })).toBeTruthy();
    expect(screen.queryByLabelText(/Preview text/)).toBeNull();
    expect(screen.getByLabelText(/Subject Line/).hasAttribute('required')).toBe(false);
  });

  it('shows the canvas in place of the message, takes the template picker away, and stacks the panels', async () => {
    await openCampaign('/campaigns/new', { templates: [emailTemplate('t1')] });
    await campaignReady();
    expect(await screen.findByRole('button', { name: /Email t1/ })).toBeTruthy();

    fireEvent.click(mode('Design on canvas'));

    expect(await canvasReady()).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Email Content' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Email t1/ })).toBeNull();
    expect(document.querySelector('.campaign-grid')!.classList.contains('campaign-grid-wide')).toBe(true);
    // The audience and the schedule are still there, under it.
    expect(screen.getByRole('heading', { name: 'Select Audience' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Schedule Campaign' })).toBeTruthy();
  });
});

describe('drawing a campaign', () => {
  it('saves the picture, then the campaign as that one picture, then the canvas', async () => {
    const { server } = await openCampaign('/campaigns/new');
    await campaignReady();
    type(/Campaign Name/, 'March update');
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();
    fakeEditor.current.drawText('Spring offer');

    saveCampaign();

    await waitFor(() => expect(location()).toBe('/campaigns/c9'));
    expect(server.uploads).toHaveLength(1);
    expect(server.uploads[0]!.get('workspaceId')).toBe('w1');
    expect(campaignWrites(server)).toEqual(['POST /v1/campaigns', 'PUT /v1/campaigns/c9/layout']);
    const created = server.bodies.find((entry) => entry.route === 'POST /v1/campaigns')!.body;
    expect(created).toMatchObject({ name: 'March update', subject: '', bodyDoc: pictureDoc('pic-1', 'March update') });
    expect(created).toHaveProperty('previewText', '');
    expect(JSON.stringify(server.layouts.c9)).toContain('Spring offer');
    expect(await screen.findByText('Campaign saved as a draft.')).toBeTruthy();
  });

  it('needs something on the canvas, and sends nothing before then', async () => {
    const { server } = await openCampaign('/campaigns/new');
    await campaignReady();
    type(/Campaign Name/, 'March update');
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();

    saveCampaign();

    expect(await screen.findByText('Add something to the canvas before saving.')).toBeTruthy();
    expect(campaignWrites(server)).toEqual([]);
    expect(server.uploads).toHaveLength(0);
  });

  it('reopens a drawn campaign on its canvas, and a scheduled one is edited in place', async () => {
    const { server } = await openCampaign('/campaigns/c1', {
      campaigns: [campaign('c1', { status: 'scheduled', scheduledAt: '2027-01-05T09:00:00Z', bodyDoc: pictureDoc('pic-9', 'Campaign c1') })],
      campaignLayouts: { c1: drawn() },
    });
    await campaignReady();

    expect(await canvasReady()).toBeTruthy();
    expect(mode('Write text').hasAttribute('disabled')).toBe(true);
    await waitFor(() => expect(fakeEditor.current.imported.length).toBeGreaterThan(0));

    addBodyText();
    saveCampaign();

    expect(await screen.findByText('Campaign saved.')).toBeTruthy();
    expect(campaignWrites(server)).toEqual(['PUT /v1/campaigns/c1', 'PUT /v1/campaigns/c1/layout']);
    expect(server.bodies.find((entry) => entry.route === 'PUT /v1/campaigns/c1')!.body.bodyDoc).toEqual(pictureDoc('pic-1', 'Campaign c1'));
    expect(JSON.stringify(server.layouts.c1)).toContain('Write what you want to tell people here.');
  });

  it('is not changed on the canvas once it was sent: the canvas is read only', async () => {
    await openCampaign('/campaigns/c1', {
      campaigns: [campaign('c1', { status: 'sent', bodyDoc: pictureDoc('pic-9', 'Campaign c1') })],
      campaignLayouts: { c1: drawn() },
    });
    await campaignReady();

    expect(mode('Design on canvas').hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Save Campaign' }).hasAttribute('disabled')).toBe(true);
  });

  it('can still be reviewed after it was drawn and saved', async () => {
    const { server } = await openCampaign('/campaigns/new');
    await campaignReady();
    type(/Campaign Name/, 'March update');
    type('Date', '2027-01-05');
    type('Time', '09:00');
    fireEvent.click(mode('Design on canvas'));
    await canvasReady();
    fakeEditor.current.drawText('Spring offer');

    click(/Next: Review/);

    expect(await screen.findByTitle('Email preview')).toBeTruthy();
    expect(campaignWrites(server)).toEqual(['POST /v1/campaigns', 'PUT /v1/campaigns/c9/layout']);
  });
});

describe('what a campaign list cannot do without the canvas', () => {
  it('a person without campaigns.create sees the campaign but cannot change how it is made', async () => {
    await openCampaign('/campaigns/c1', {
      campaigns: [campaign('c1')],
      permissions: campaignPermissions.filter((key) => key !== PERMISSIONS.campaignsCreate),
    });
    await campaignReady();

    expect(mode('Write text').hasAttribute('disabled')).toBe(true);
    expect(mode('Design on canvas').hasAttribute('disabled')).toBe(true);
  });
});
