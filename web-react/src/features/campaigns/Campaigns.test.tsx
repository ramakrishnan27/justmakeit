import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RichDoc } from '@/api/content';
import { PERMISSIONS } from '@/access/permissions';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { campaign, campaignPermissions, campaignServer, contact } from '@/test/campaigns';
import { emailTemplate } from '@/test/emailTemplates';
import { renderApp } from '@/test/renderApp';

// Tiptap needs a real browser to be typed into; here the editor is a plain text box that speaks the same language.
vi.mock('@/features/content/richText/RichTextEditor', () => ({
  RichTextEditor: ({ value, onChange, disabled, labelledBy }: { value: RichDoc; onChange: (doc: RichDoc) => void; disabled?: boolean; labelledBy: string }) => (
    <textarea aria-labelledby={labelledBy} disabled={disabled} value={plainText(value)} onChange={(event) => onChange(docFromText(event.target.value))} />
  ),
}));

type Options = Parameters<typeof campaignServer>[0];
const without = (...keys: string[]) => campaignPermissions.filter((key) => !keys.includes(key));
const location = () => screen.getByTestId('location').textContent;
const type = (name: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

async function open(path: string, options: Options = {}) {
  const server = campaignServer(options);
  const view = await renderApp(path, server.routes);
  return { ...view, server };
}

describe('the campaign list', () => {
  it('shows the campaigns, with only email available to create', async () => {
    await open('/campaigns', { campaigns: [campaign('c1', { status: 'scheduled', scheduledAt: '2027-01-05T09:00:00Z' })] });

    expect((await screen.findByRole('link', { name: 'Campaign c1' })).getAttribute('href')).toBe('/campaigns/c1');
    expect(screen.getByText('3 recipients')).toBeTruthy();
    click(/Create Campaign/);
    const menu = within(screen.getByRole('menu', { name: 'Kind of campaign' }));
    expect(menu.getByRole('menuitem', { name: 'Email Campaign' }).getAttribute('href')).toBe('/campaigns/new');
    for (const name of [/SMS/, /WhatsApp/, /Telegram/]) {
      expect(menu.getByRole('menuitem', { name }).matches(':disabled')).toBe(true);
    }
  });

  it('takes a scheduled campaign back to draft, and deletes only after asking', async () => {
    const { server } = await open('/campaigns', { campaigns: [campaign('c1', { status: 'scheduled', scheduledAt: '2027-01-05T09:00:00Z' })] });
    await screen.findByRole('link', { name: 'Campaign c1' });

    click('Actions for Campaign c1');
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to draft' }));
    await screen.findByText('“Campaign c1” was taken back to a draft.');

    await screen.findByRole('link', { name: 'Campaign c1' });
    click('Actions for Campaign c1');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(server.requests.some((r) => r.startsWith('DELETE'))).toBe(false);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await screen.findByText('There are no campaigns yet.');
  });

  it('offers nothing that changes things to someone who may only look', async () => {
    await open('/campaigns', {
      campaigns: [campaign('c1')],
      permissions: without(PERMISSIONS.campaignsCreate, PERMISSIONS.campaignsSchedule, PERMISSIONS.contactsView),
    });
    await screen.findByRole('link', { name: 'Campaign c1' });

    expect(screen.queryByRole('button', { name: /Create Campaign/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Contacts' })).toBeNull();
    click('Actions for Campaign c1');
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Open']);
  });

  it('is not mounted without campaigns.view', async () => {
    const { server } = await open('/campaigns', { permissions: [PERMISSIONS.dashboardView] });

    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(server.requests).toEqual([]);
  });
});

describe('what sending did', () => {
  const progress = { sent: 1, failed: 0, waiting: 4, problem: null, detail: null };
  const refused = { sent: 0, failed: 0, waiting: 2, problem: 'authentication_failed', detail: '535 bad credentials' };

  it('is shown in the list, and a send under way can be stopped', async () => {
    const { server } = await open('/campaigns', { campaigns: [campaign('c1', { status: 'sending', send: progress })] });
    await screen.findByRole('link', { name: 'Campaign c1' });

    expect(screen.getByText('1 sent · 4 not sent yet')).toBeTruthy();
    click('Actions for Campaign c1');
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop sending' }));

    expect(await screen.findByText('Sending “Campaign c1” was stopped. It is a draft again.')).toBeTruthy();
    expect(server.requests).toContain('POST /v1/campaigns/c1/unschedule');
  });

  it('says why a campaign failed, with what the mail server said, and lets it be taken back', async () => {
    await open('/campaigns/c1', { campaigns: [campaign('c1', { status: 'failed', send: refused })] });
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

    expect(screen.getByText('The mail server did not accept the username or password.')).toBeTruthy();
    expect(screen.getByText('The mail server said: 535 bad credentials')).toBeTruthy();
    expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(true);
    click('Back to draft');
    await waitFor(() => expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(false));
  });

  it('offers nothing to take back once sent', async () => {
    await open('/campaigns/c1', { campaigns: [campaign('c1', { status: 'sent', send: { ...progress, sent: 5, waiting: 0 } })] });
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

    expect(screen.getByText('5 sent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Back to draft|Stop sending/ })).toBeNull();
  });
});

describe('writing a campaign', () => {
  it('saves a draft, reviews it and schedules it', async () => {
    const { server } = await open('/campaigns/new');
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });
    type(/Campaign Name/, 'March update');
    type(/Subject Line/, 'New features');
    fireEvent.change(screen.getByRole('textbox', { name: 'Email Content' }), { target: { value: 'Hello' } });
    type('Date', '2027-01-05');
    type('Time', '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Segments' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Chennai/ }));
    await screen.findByText('≈ 50% of reachable');

    click(/Next: Review/);

    expect(await screen.findByTitle('Email preview')).toBeTruthy();
    expect(location()).toBe('/campaigns/c9');
    const saved = server.bodies.find((entry) => entry.route === 'POST /v1/campaigns')?.body;
    expect(saved).toMatchObject({ workspaceId: 'w1', channel: 'email', name: 'March update', audience: { locations: ['Chennai'] } });
    expect(saved?.scheduledAt).toBe(new Date(2027, 0, 5, 9, 0).toISOString());
    expect(screen.getByTitle('Email preview').getAttribute('sandbox')).toBe('');
    expect(screen.getByText(/with an unsubscribe link under it/)).toBeTruthy();

    click('Schedule Campaign');
    expect(await screen.findByText('Campaign scheduled. It will be sent at that time.')).toBeTruthy();
    expect(server.requests).toContain('POST /v1/campaigns/c9/schedule');
  });

  it('says what is missing without asking the server', async () => {
    const { server } = await open('/campaigns/new');
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

    click('Save Campaign');

    expect(screen.getByText('Campaign name is required.')).toBeTruthy();
    expect(screen.getByText('Subject line is required.')).toBeTruthy();
    expect(server.requests).not.toContain('POST /v1/campaigns');
  });

  it('copies a saved email template, asking before it replaces a message', async () => {
    await open('/campaigns/new', { templates: [emailTemplate('t1')] });
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });
    const message = () => screen.getByRole('textbox', { name: 'Email Content' }) as HTMLTextAreaElement;
    fireEvent.change(message(), { target: { value: 'Mine' } });

    fireEvent.click(await screen.findByRole('button', { name: 'Email t1' }));
    const dialog = await screen.findByRole('dialog');
    expect(message().value).toBe('Mine');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Replace' }));

    await waitFor(() => expect(message().value).toBe('Body of t1'));
    expect((screen.getByLabelText(/Subject Line/) as HTMLInputElement).value).toBe('Subject t1');
  });

  it('is read only when scheduled', async () => {
    await open('/campaigns/c1', { campaigns: [campaign('c1', { status: 'scheduled', scheduledAt: '2027-01-05T09:00:00Z' })] });
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

    expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Save Campaign' }).matches(':disabled')).toBe(true);
    click('Back to draft');
    await waitFor(() => expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(false));
  });
});

describe('contacts', () => {
  it('lists them and uploads a file, saying which rows were left out', async () => {
    const { server } = await open('/campaigns/contacts', { contacts: [contact('p1')] });
    expect(await screen.findByText('p1@example.com')).toBeTruthy();

    click(/Upload Contacts/);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('link', { name: 'Download a sample file' }).getAttribute('href')).toBe('/v1/contacts/sample');
    fireEvent.change(dialog.getByLabelText(/CSV file/), { target: { files: [new File(['UID\n1'], 'c.csv', { type: 'text/csv' })] } });
    fireEvent.click(dialog.getByRole('button', { name: 'Upload' }));

    expect(await dialog.findByText('2 added, 1 updated, 1 left out.')).toBeTruthy();
    expect(dialog.getByText('Row 4: Customer Email is not an email address.')).toBeTruthy();
    expect(server.requests).toContain('POST /v1/contacts/import');
  });

  const inDialog = () => within(screen.getByRole('dialog'));
  const fill = (label: string, value: string) => fireEvent.change(inDialog().getByLabelText(label), { target: { value } });

  it('adds one contact by hand, starting from the product name', async () => {
    const { server } = await open('/campaigns/contacts');
    await screen.findByText(/No contacts have been uploaded/);

    click('Add Contact');
    expect((inDialog().getByLabelText('Product name') as HTMLInputElement).value).toBe('Main');
    fireEvent.click(inDialog().getByRole('button', { name: 'Add contact' }));
    expect(inDialog().getByText('UID is required.')).toBeTruthy();
    expect(server.requests).not.toContain('POST /v1/contacts');

    fill('UID', 'C-9');
    fill('Customer name', 'Mala');
    fill('Customer email', 'mala@example.com');
    fill('Mobile number', '9876543210');
    fill('Location', 'Salem');
    fill('Client name', 'RK');
    // Each message went when its field was filled in, and the line above the form with the last one.
    expect(inDialog().queryByText(/is required/)).toBeNull();
    expect(inDialog().queryByText('Fill in what is marked below.')).toBeNull();
    fireEvent.click(inDialog().getByRole('button', { name: 'Add contact' }));

    expect(await screen.findByText('Mala was added.')).toBeTruthy();
    expect(await screen.findByText('mala@example.com')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(server.bodies.find((entry) => entry.route === 'POST /v1/contacts')?.body).toMatchObject({
      workspaceId: 'w1',
      uid: 'C-9',
      productName: 'Main',
      status: 'active',
    });
  });

  it('edits a contact with the version it loaded', async () => {
    const { server } = await open('/campaigns/contacts', { contacts: [contact('p1', { status: 'unsubscribed' })] });
    await screen.findByText('p1@example.com');

    click('Edit Person p1');
    expect(inDialog().getByRole('button', { name: 'Save changes' }).matches(':disabled')).toBe(true);
    fill('Location', 'Madurai');
    fill('Status', 'active');
    expect(inDialog().getByText(/asked to receive your email again/)).toBeTruthy();
    fireEvent.click(inDialog().getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Person p1 was saved.')).toBeTruthy();
    expect(await screen.findByText('Madurai')).toBeTruthy();
    const sent = server.bodies.find((entry) => entry.route === 'PUT /v1/contacts/p1')?.body;
    expect(sent).toMatchObject({ location: 'Madurai', status: 'active', expectedUpdatedAt: contact('p1').updatedAt });
    expect('workspaceId' in (sent ?? {})).toBe(false);
  });

  it('keeps the form open and says why when the UID is taken', async () => {
    await open('/campaigns/contacts', { contacts: [contact('p1')] });
    await screen.findByText('p1@example.com');

    click('Add Contact');
    for (const label of ['UID', 'Customer name', 'Customer email', 'Mobile number', 'Location', 'Client name']) {
      fill(label, label === 'UID' ? 'U-p1' : 'x');
    }
    fireEvent.click(inDialog().getByRole('button', { name: 'Add contact' }));

    expect(await inDialog().findByText('There is already a contact with that UID here.')).toBeTruthy();
    expect((inDialog().getByLabelText('UID') as HTMLInputElement).value).toBe('U-p1');
  });

  it('draws no add, edit, upload or delete without contacts.manage', async () => {
    await open('/campaigns/contacts', { contacts: [contact('p1')], permissions: without(PERMISSIONS.contactsManage) });
    await screen.findByText('p1@example.com');

    expect(screen.queryByRole('button', { name: /Upload Contacts/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add Contact/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('is not mounted without contacts.view', async () => {
    const { server } = await open('/campaigns/contacts', { permissions: without(PERMISSIONS.contactsView) });

    expect(await screen.findByText(/do not have access/i)).toBeTruthy();
    expect(server.requests).toEqual([]);
  });
});
