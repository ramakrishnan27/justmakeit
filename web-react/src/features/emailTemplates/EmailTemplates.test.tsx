import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RichDoc } from '@/api/content';
import { PERMISSIONS } from '@/access/permissions';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { template } from '@/test/content';
import { emailPermissions, emailServer, emailTemplate, type EmailServerOptions } from '@/test/emailTemplates';
import { jsonResponse, requestLine, type Handler } from '@/test/helpers';
import { renderApp } from '@/test/renderApp';

// Tiptap needs a real browser to be typed into; its own tests are in RichTextEditor.test.tsx. Here the editor is a plain text box
// that speaks the same language (a document in, a document out), so these tests are about the pages around it.
vi.mock('@/features/content/richText/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange, disabled, labelledBy }: { value: RichDoc; onChange: (doc: RichDoc) => void; disabled?: boolean; labelledBy: string }) => (
    <textarea aria-labelledby={labelledBy} disabled={disabled} value={plainText(value)} onChange={(event) => onChange(docFromText(event.target.value))} />
  ),
}));

const location = () => screen.getByTestId('location').textContent;
const viewer = [PERMISSIONS.dashboardView, PERMISSIONS.contentStudioView, PERMISSIONS.emailTemplatesView];
const isDisabled = (element: HTMLElement) => element.matches(':disabled');

function open(path: string, options: EmailServerOptions = {}, overrides: Record<string, Handler> = {}) {
  const server = emailServer(options, overrides);
  return renderApp(path, server.routes).then((view) => ({ ...view, server }));
}

const field = (name: string | RegExp) => screen.getByRole('textbox', { name }) as HTMLInputElement;
const nameField = () => field('Template name');
const subjectField = () => field(/^Subject/);
const bodyField = () => field('Message');
const type = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const actions = () => within(screen.getByRole('group', { name: 'Template actions' }));
const save = () => fireEvent.click(actions().getByRole('button', { name: 'Save Template' }));
const ready = (heading = 'New Email Template') => screen.findByRole('heading', { level: 1, name: heading });
const preview = () => screen.getByTitle('Email preview') as HTMLIFrameElement;

function fill(name = 'News', subject = 'Hello', body = 'The body') {
  type(nameField(), name);
  type(subjectField(), subject);
  type(bodyField(), body);
}

describe('Create New Content and the tabs', () => {
  it('offers an Email Template beside the kinds of post', async () => {
    await open('/content-studio');
    fireEvent.click(await screen.findByRole('button', { name: /Create New Content/ }));

    const menu = within(screen.getByRole('menu', { name: 'Kind of content' }));
    expect(menu.getByRole('menuitem', { name: 'Email Template' }).getAttribute('href')).toBe('/content-studio/email/start');
    expect(menu.getByRole('menuitem', { name: 'Blog Post' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /Email Templates/ }).getAttribute('href')).toBe('/content-studio?type=email_template');
  });

  it('offers neither the entry nor the tab to someone who may not', async () => {
    await open('/content-studio', { permissions: [PERMISSIONS.dashboardView, PERMISSIONS.contentStudioView, PERMISSIONS.contentStudioCreate] });
    fireEvent.click(await screen.findByRole('button', { name: /Create New Content/ }));

    expect(screen.queryByRole('menuitem', { name: 'Email Template' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Email Templates/ })).toBeNull();
  });

  it('offers only the email template to someone who writes email but no posts', async () => {
    await open('/content-studio/email', { permissions: [...viewer, PERMISSIONS.emailTemplatesManage] });
    fireEvent.click(await screen.findByRole('button', { name: /Create New Content/ }));

    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Email Template']);
  });
});

describe('who may open the pages', () => {
  it('never draws the list, or asks for it, without emailtemplates.view', async () => {
    const { server } = await open('/content-studio/email', { permissions: [PERMISSIONS.dashboardView, PERMISSIONS.contentStudioView] });

    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(server.requests).toEqual([]);
  });

  it('never draws the new page without emailtemplates.manage', async () => {
    const { server } = await open('/content-studio/email/new', { permissions: viewer });

    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(server.requests).toEqual([]);
  });
});

const emailTab = '/content-studio?type=email_template';
const rows = async () => within(await screen.findByRole('table', { name: 'Content' })).getAllByRole('row').slice(1);
const openMenu = async (name: string) => {
  fireEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  return within(screen.getByRole('menu', { name: `Actions for ${name}` }));
};
const menuNames = (menu: ReturnType<typeof within>) => menu.getAllByRole('menuitem').map((item: HTMLElement) => item.textContent);

describe('email templates in the content list', () => {
  it('are rows of All Content, counted, with their subject, the status Template and the Email platform', async () => {
    await open('/content-studio', { templates: [emailTemplate('e1'), emailTemplate('e2')] });

    const found = await rows();
    expect(found).toHaveLength(2);
    const first = within(found[0]!);
    expect(first.getByRole('link', { name: 'Email e1' }).getAttribute('href')).toBe('/content-studio/email/e1');
    expect(first.getByText('Subject e1')).toBeTruthy();
    expect(first.getByText('Template')).toBeTruthy();
    expect(first.getByText('Email Template')).toBeTruthy();
    expect(within(first.getByRole('list', { name: 'Platforms' })).getByText('Email')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All Content (2)' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Email Templates (2)' })).toBeTruthy();
  });

  it('have a tab of their own, where status and platform cannot be chosen', async () => {
    await open('/content-studio?status=draft&platform=x', { templates: [emailTemplate('e1')] });

    fireEvent.click(await screen.findByRole('link', { name: /Email Templates/ }));

    expect(await screen.findByRole('link', { name: 'Email e1' })).toBeTruthy();
    expect(location()).toBe(emailTab);
    expect(screen.getByRole('link', { name: 'Email Templates (1)' }).getAttribute('aria-current')).toBe('page');
    expect(isDisabled(screen.getByRole('combobox', { name: 'Status' }))).toBe(true);
    expect(isDisabled(screen.getByRole('combobox', { name: 'Platform' }))).toBe(true);
    expect(isDisabled(screen.getByRole('combobox', { name: 'Date range' }))).toBe(false);
  });

  it('says when there are none', async () => {
    await open(emailTab, { templates: [] });

    expect(await screen.findByText('There are no email templates yet.')).toBeTruthy();
  });

  it('are opened by the old address, which keeps the product chosen', async () => {
    const workspace = '22222222-2222-2222-2222-222222222222';
    await open(`/content-studio/email?workspace=${workspace}`);

    await waitFor(() => expect(location()).toBe(`${emailTab}&workspace=${workspace}`));
  });

  it('are narrowed by product like the posts', async () => {
    const workspaces = [
      { id: '11111111-1111-1111-1111-111111111111', name: 'Phones', createdAt: '2026-03-05T10:30:00Z' },
      { id: '22222222-2222-2222-2222-222222222222', name: 'Tablets', createdAt: '2026-03-06T10:30:00Z' },
    ];
    const { server } = await open(emailTab, {
      workspaces,
      templates: [emailTemplate('e1', { workspaceId: workspaces[0]!.id }), emailTemplate('e2', { workspaceId: workspaces[1]!.id })],
    });
    await screen.findByRole('link', { name: 'Email e1' });

    fireEvent.change(screen.getByRole('combobox', { name: 'All products' }), { target: { value: workspaces[1]!.id } });

    await waitFor(() => expect(screen.queryByRole('link', { name: 'Email e1' })).toBeNull());
    expect(screen.getByRole('link', { name: 'Email e2' })).toBeTruthy();
    expect(server.requests.at(-1)).toContain(`workspaceId=${workspaces[1]!.id}`);
  });

  it('offers a manager Edit, Duplicate and Delete, and a viewer only to open them', async () => {
    const manager = await open(emailTab, { templates: [emailTemplate('e1')] });
    expect(menuNames(await openMenu('Email e1'))).toEqual(['Edit', 'Duplicate', 'Delete']);
    manager.unmount();

    await open(emailTab, { templates: [emailTemplate('e1')], permissions: viewer });
    const menu = await openMenu('Email e1');
    expect(menuNames(menu)).toEqual(['Open']);
    expect(menu.getByRole('menuitem', { name: 'Open' }).getAttribute('href')).toBe('/content-studio/email/e1');
  });

  it('copies a template and opens the copy without reading it again', async () => {
    const { server } = await open('/content-studio', { templates: [emailTemplate('e1')] });

    fireEvent.click((await openMenu('Email e1')).getByRole('menuitem', { name: 'Duplicate' }));

    expect(await screen.findByText('A copy was made.')).toBeTruthy();
    await ready('Copy of Email e1');
    expect(nameField().value).toBe('Copy of Email e1');
    expect(server.requests).toContain('POST /v1/email/templates/e1/duplicate');
    expect(server.requests).not.toContain(`GET ${location()!.replace('/content-studio/email', '/v1/email/templates')}`);
  });

  it('asks before deleting, then says it is gone', async () => {
    const { server } = await open(emailTab, { templates: [emailTemplate('e1'), emailTemplate('e2')] });

    fireEvent.click((await openMenu('Email e1')).getByRole('menuitem', { name: 'Delete' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Delete this email template?' }));
    expect(server.requests.some((line) => line.startsWith('DELETE'))).toBe(false);
    fireEvent.click(dialog.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('“Email e1” was deleted.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Email e1' })).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.requests).toContain('DELETE /v1/email/templates/e1');
    expect(server.requests.some((line) => line.startsWith('DELETE /v1/content'))).toBe(false);
  });

  it('keeps the question open with the reason when deleting fails', async () => {
    await open(emailTab, { templates: [emailTemplate('e1')] }, {
      'DELETE /v1/email/templates/e1': () => jsonResponse(404, { code: 'email_template_not_found', detail: 'x' }),
    });

    fireEvent.click((await openMenu('Email e1')).getByRole('menuitem', { name: 'Delete' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    expect(await within(screen.getByRole('dialog')).findByText('That email template was not found. It may have been deleted.')).toBeTruthy();
  });

  it('says Email is not enabled: templates can be read and deleted, not added or copied', async () => {
    await open(emailTab, { templates: [emailTemplate('e1')], emailEnabled: false });

    expect(await screen.findByText(/Email is not enabled for your organization/)).toBeTruthy();
    expect(menuNames(await openMenu('Email e1'))).toEqual(['Open', 'Delete']);
  });
});

describe('writing a new template', () => {
  it('says what is missing and sends nothing', async () => {
    const { server } = await open('/content-studio/email/new');
    await ready();

    save();

    expect(await screen.findByText('Fill in what is marked below.')).toBeTruthy();
    expect(screen.getByText('Name is required.')).toBeTruthy();
    expect(screen.queryByText('Subject is required.')).toBeNull();
    expect(screen.getByText('Write the email before saving.')).toBeTruthy();
    expect(server.requests.some((line) => line.startsWith('POST'))).toBe(false);
  });

  it('saves into the product the address names, and the address then names the template', async () => {
    const { server } = await open('/content-studio/email/new');
    await ready();

    fill(' News ', ' Hello ', 'The body');
    expect(screen.queryByRole('textbox', { name: /Preview text/ })).toBeNull();
    save();

    expect(await screen.findByText('Template saved.')).toBeTruthy();
    await waitFor(() => expect(location()).toBe('/content-studio/email/new-1'));
    await ready('News');
    expect(server.bodies[0]!.body).toMatchObject({ workspaceId: 'w1', name: 'News', subject: 'Hello', previewText: '' });
    expect(server.bodies[0]!.body).not.toHaveProperty('expectedUpdatedAt');
    expect(plainText(server.bodies[0]!.body.bodyDoc as RichDoc)).toBe('The body');
    expect(server.requests).not.toContain('GET /v1/email/templates/new-1');
  });

  it('lets a person with several products choose, starting with the one in the address', async () => {
    const workspaces = [
      { id: 'w1', name: 'Phones', createdAt: '2026-03-05T10:30:00Z' },
      { id: 'w2', name: 'Tablets', createdAt: '2026-03-06T10:30:00Z' },
    ];
    const { server } = await open('/content-studio/email/new?workspace=w2', { workspaces });
    await ready();

    expect((screen.getByRole('combobox', { name: 'Product' }) as HTMLSelectElement).value).toBe('w2');
    fill();
    save();

    await screen.findByText('Template saved.');
    expect(server.bodies[0]!.body.workspaceId).toBe('w2');
    // A saved template stays in its product.
    await waitFor(() => expect(isDisabled(screen.getByRole('combobox', { name: 'Product' }))).toBe(true));
  });

  it('shows how the subject and the start of the message will sit in an inbox', async () => {
    await open('/content-studio/email/new');
    await ready();
    const inbox = () => screen.getByRole('region', { name: 'In the inbox' }).textContent;

    expect(inbox()).toContain('Northwind Foods');
    fill('News', 'Big news', 'Starts like this');
    expect(inbox()).toContain('Big news');
    expect(inbox()).toContain('Starts like this');
  });

  it('says that the name is taken', async () => {
    await open('/content-studio/email/new', { templates: [emailTemplate('e1', { name: 'News' })] });
    await ready();

    fill('news');
    save();

    expect(await screen.findByText('There is already a template with that name.')).toBeTruthy();
    expect(location()).toBe('/content-studio/email/new');
  });

  it('asks before leaving with unsaved work', async () => {
    await open('/content-studio/email/new');
    await ready();
    type(subjectField(), 'Half written');

    fireEvent.click(screen.getByRole('link', { name: 'Back to email templates' }));

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Leave without saving?')).toBeTruthy();
    expect(location()).toBe('/content-studio/email/new');
    fireEvent.click(dialog.getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(location()).toBe('/content-studio?type=email_template'));
  });
});

describe('what one page hands to the next', () => {
  const handed = () => screen.getByTestId('location').getAttribute('data-state');

  // A browser reload keeps a history entry's state: a template left there would be shown again, older than what was saved since.
  it('is used once and does not stay in the history entry', async () => {
    await open('/content-studio/email/new');
    await ready();
    fill();

    save();

    await ready('News');
    expect(await screen.findByText('Template saved.')).toBeTruthy();
    await waitFor(() => expect(handed()).toBe('null'));
    expect(subjectField().value).toBe('Hello');
  });

  it('is not shown again after reloading the latest version', async () => {
    const { server } = await open('/content-studio/email/new');
    await ready();
    fill();
    save();
    await ready('News');
    await screen.findByText('Template saved.');
    Object.assign(server.templates[0]!, { subject: 'Theirs', updatedAt: '2026-11-30T09:00:00.0000000+00:00' });

    type(subjectField(), 'Mine');
    save();
    fireEvent.click(await screen.findByRole('button', { name: 'Reload the latest version' }));

    await waitFor(() => expect(subjectField().value).toBe('Theirs'));
    expect(screen.queryByText('Template saved.')).toBeNull();
    expect(server.requests).toContain('GET /v1/email/templates/new-1');
  });
});

describe('editing', () => {
  const existing = () => emailTemplate('e1');

  it('reads the template and saves against the version it loaded, again and again', async () => {
    const { server } = await open('/content-studio/email/e1', { templates: [existing()] });
    await ready('Email e1');
    const loaded = server.templates[0]!.updatedAt;

    type(subjectField(), 'Better');
    save();
    expect(await screen.findByText('Template saved.')).toBeTruthy();
    const second = server.templates[0]!.updatedAt;
    type(subjectField(), 'Best');
    save();
    await waitFor(() => expect(server.templates[0]!.subject).toBe('Best'));

    expect(server.bodies.map((entry) => entry.body.expectedUpdatedAt)).toEqual([loaded, second]);
    expect(server.bodies[0]!.body).not.toHaveProperty('workspaceId');
  });

  it('offers to reload when someone else saved in between, and shows what they saved', async () => {
    const { server } = await open('/content-studio/email/e1', { templates: [existing()] });
    await ready('Email e1');
    Object.assign(server.templates[0]!, { subject: 'Theirs', updatedAt: '2026-11-30T09:00:00.0000000+00:00' });

    type(subjectField(), 'Mine');
    save();
    fireEvent.click(await screen.findByRole('button', { name: 'Reload the latest version' }));

    await waitFor(() => expect(subjectField().value).toBe('Theirs'));
    expect(screen.queryByText('Template saved.')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is read only for a role that cannot manage, which can still preview', async () => {
    const { server } = await open('/content-studio/email/e1', { templates: [existing()], permissions: viewer });
    await ready('Email e1');

    expect(screen.getByText('Your role can look at this template but not change it.')).toBeTruthy();
    expect(isDisabled(subjectField())).toBe(true);
    expect(isDisabled(bodyField())).toBe(true);
    expect(isDisabled(actions().getByRole('button', { name: 'Save Template' }))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Copy from a saved template' })).toBeNull();

    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));
    expect(preview().getAttribute('src')).toBe('/v1/email/templates/e1/preview');
    expect(server.requests.some((line) => !line.startsWith('GET'))).toBe(false);
  });

  it('is read only while Email is not enabled', async () => {
    await open('/content-studio/email/e1', { templates: [existing()], emailEnabled: false });
    await ready('Email e1');

    expect(screen.getByText(/Email is not enabled for your organization/)).toBeTruthy();
    expect(isDisabled(subjectField())).toBe(true);
    expect(isDisabled(actions().getByRole('button', { name: 'Save Template' }))).toBe(true);
    expect(isDisabled(actions().getByRole('button', { name: 'Preview' }))).toBe(false);
  });

  it('says a template that is gone was not found', async () => {
    await open('/content-studio/email/nothing');

    expect(await screen.findByText('That email template was not found. It may have been deleted.')).toBeTruthy();
  });
});

describe('the preview', () => {
  it('is the saved email in a frame that may do nothing at all', async () => {
    const { server } = await open('/content-studio/email/e1', { templates: [emailTemplate('e1')] });
    await ready('Email e1');

    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));

    expect(preview().getAttribute('src')).toBe('/v1/email/templates/e1/preview');
    expect(preview().getAttribute('sandbox')).toBe('');
    expect(preview().hasAttribute('srcdoc')).toBe(false);
    // Nothing had changed, so nothing was saved, and the page never fetches the HTML itself.
    expect(server.requests.some((line) => line.startsWith('PUT') || line.includes('/preview'))).toBe(false);
  });

  it('saves first when something is unsaved', async () => {
    const { server } = await open('/content-studio/email/e1', { templates: [emailTemplate('e1')] });
    await ready('Email e1');

    type(subjectField(), 'Changed');
    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));

    expect(await screen.findByTitle('Email preview')).toBeTruthy();
    expect(server.templates[0]!.subject).toBe('Changed');
    expect(screen.getByRole('dialog').textContent).toContain('Subject: Changed');
  });

  it('saves a new template, then opens the preview on its own address', async () => {
    await open('/content-studio/email/new');
    await ready();
    fill();

    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));

    expect((await screen.findByTitle('Email preview')).getAttribute('src')).toBe('/v1/email/templates/new-1/preview');
    expect(location()).toBe('/content-studio/email/new-1');
  });

  it('does not open when the save is refused', async () => {
    await open('/content-studio/email/new');
    await ready();

    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));

    expect(await screen.findByText('Fill in what is marked below.')).toBeTruthy();
    expect(screen.queryByTitle('Email preview')).toBeNull();
  });

  it('narrows to a phone and back, and closes', async () => {
    await open('/content-studio/email/e1', { templates: [emailTemplate('e1')] });
    await ready('Email e1');
    fireEvent.click(actions().getByRole('button', { name: 'Preview' }));
    const dialog = within(screen.getByRole('dialog'));

    fireEvent.click(dialog.getByRole('button', { name: 'Phone' }));
    expect(preview().className).toContain('email-frame-phone');
    expect(dialog.getByRole('button', { name: 'Phone' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(dialog.getByRole('button', { name: 'Desktop' }));
    expect(preview().className).toContain('email-frame-desktop');
    fireEvent.click(dialog.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTitle('Email preview')).toBeNull();
  });
});

describe('copying from a saved template', () => {
  const saved = [template('t1', { name: 'Smart Phone blogs: Ad one', title: 'The new phone', contentType: 'blog_post' })];
  const openCopy = () => fireEvent.click(screen.getByRole('button', { name: 'Copy from a saved template' }));
  const pick = async () => fireEvent.click(await screen.findByRole('button', { name: /Smart Phone blogs: Ad one/ }));

  it('fills an empty email with the template, and saves it as the email’s own', async () => {
    const { server } = await open('/content-studio/email/new', { saved });
    await ready();

    openCopy();
    await pick();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(nameField().value).toBe('Smart Phone blogs: Ad one');
    expect(subjectField().value).toBe('The new phone');
    expect(bodyField().value).toBe('Body t1');
    expect(screen.getByText('“Smart Phone blogs: Ad one” was copied. Save to keep it.')).toBeTruthy();
    expect(server.requests.some((line) => line.startsWith('POST'))).toBe(false);

    save();
    await screen.findByText('Template saved.');
    expect(server.bodies[0]!.body).toMatchObject({ subject: 'The new phone', name: 'Smart Phone blogs: Ad one' });
    expect(JSON.stringify(server.bodies[0]!.body)).not.toContain('FromTemplate');
  });

  it('asks before replacing what was written', async () => {
    await open('/content-studio/email/new', { saved });
    await ready();
    fill('Mine', 'My subject', 'My words');

    openCopy();
    await pick();

    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Replace what you have written?')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    expect(subjectField().value).toBe('My subject');

    openCopy();
    await pick();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Replace' }));
    expect(subjectField().value).toBe('The new phone');
    expect(bodyField().value).toBe('Body t1');
    expect(nameField().value).toBe('Mine');
  });

  it('says how to make one when there are none', async () => {
    await open('/content-studio/email/new');
    await ready();

    openCopy();

    expect(await screen.findByText(/You have no saved templates yet/)).toBeTruthy();
  });

  it('is not offered to someone who cannot see Content Studio’s templates', async () => {
    const { fetchFn } = await open('/content-studio/email/new', {
      permissions: emailPermissions.filter((key) => key !== PERMISSIONS.contentStudioView && key !== PERMISSIONS.contentStudioCreate),
    });
    await ready();

    expect(screen.queryByRole('button', { name: 'Copy from a saved template' })).toBeNull();
    expect(fetchFn.calls.map(requestLine).some((line) => line.includes('/v1/content/'))).toBe(false);
  });
});

describe('the top of the editor and its details card', () => {
  const badge = () => document.querySelector('.composer-state')!.textContent;
  const card = () => screen.getByRole('heading', { level: 2, name: 'Template Details' }).closest('details') as HTMLDetailsElement;

  it('names the template as it is typed, and says whether it is saved', async () => {
    await open('/content-studio/email/new');
    await ready();
    expect(badge()).toBe('Not saved yet');

    fill('Spring news');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Spring news');
    save();
    expect(await screen.findByText('Template saved.')).toBeTruthy();
    await waitFor(() => expect(badge()).toBe('Saved'));

    type(subjectField(), 'Changed');
    expect(badge()).toBe('Unsaved changes');
  });

  it('opens the details again when something in them needs filling in', async () => {
    await open('/content-studio/email/new');
    await ready();
    card().open = false;
    fireEvent(card(), new Event('toggle'));
    expect(card().open).toBe(false);

    save();

    expect(await screen.findByText('Name is required.')).toBeTruthy();
    await waitFor(() => expect(card().open).toBe(true));
  });
});
