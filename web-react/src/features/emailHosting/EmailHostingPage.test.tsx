import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/access/permissions';
import type { EmailHostingConfig } from '@/api/types';
import { jsonResponse, requestLine, type Handler, type RecordedCall } from '@/test/helpers';
import { dashboardItem, memberServer, platformsItem, renderApp, type MemberOptions } from '@/test/renderApp';

const manage = [PERMISSIONS.dashboardView, PERMISSIONS.platformsView, PERMISSIONS.workspacesView, PERMISSIONS.emailHostingManage];
const workspaces = [
  { id: 'w1', name: 'Alpha Soap', createdAt: '2026-03-05T10:30:00Z' },
  { id: 'w2', name: 'Beta Juice', createdAt: '2026-03-06T10:30:00Z' },
];

const config = (name: string, overrides: Partial<EmailHostingConfig> = {}): EmailHostingConfig => ({
  id: `h-${name}`,
  workspaceId: 'w1',
  name,
  host: 'smtp.example.com',
  port: 587,
  security: 'starttls',
  username: 'mailer@example.com',
  fromName: 'Alpha Soap',
  fromEmail: 'news@example.com',
  replyTo: null,
  isDefault: false,
  createdAt: '2026-11-29T10:00:00Z',
  updatedAt: '2026-11-29T10:00:00Z',
  ...overrides,
});

interface Server {
  items: EmailHostingConfig[];
  emailEnabled?: boolean;
  passwordStorageReady?: boolean;
}

/** A small stand-in for the API: it keeps the configurations, so what the page shows after a change comes from a fresh read. */
function fakeHosting(server: Server, overrides: Record<string, Handler> = {}): Record<string, Handler> {
  const body = (call: RecordedCall) => JSON.parse(String(call.init.body)) as Record<string, unknown>;
  const routes: Record<string, Handler> = {
    'GET /v1/workspaces': () => jsonResponse(200, workspaces),
    'GET /v1/email/hosting?workspaceId=w1': () =>
      jsonResponse(200, {
        items: server.items,
        emailEnabled: server.emailEnabled ?? true,
        passwordStorageReady: server.passwordStorageReady ?? true,
      }),
    'POST /v1/email/hosting': (call) => {
      const { password: _password, ...sent } = body(call);
      const saved = config(String(sent.name), { ...(sent as Partial<EmailHostingConfig>), id: 'h-new', isDefault: server.items.length === 0 });
      server.items = [...server.items, saved];
      return jsonResponse(201, saved);
    },
  };
  for (const item of server.items) {
    routes[`PUT /v1/email/hosting/${item.id}`] = (call) => {
      const { password: _password, ...sent } = body(call);
      const saved = { ...item, ...(sent as Partial<EmailHostingConfig>) };
      server.items = server.items.map((one) => (one.id === item.id ? saved : { ...one, isDefault: saved.isDefault ? false : one.isDefault }));
      return jsonResponse(200, saved);
    };
    routes[`DELETE /v1/email/hosting/${item.id}`] = () => {
      server.items = server.items.filter((one) => one.id !== item.id);
      return new Response(null, { status: 204 });
    };
  }
  return { ...routes, ...overrides };
}

async function open(server: Server = { items: [] }, overrides: Record<string, Handler> = {}, options: MemberOptions = {}, path = '/platforms/email/w1') {
  const view = await renderApp(
    path,
    memberServer({ permissions: manage, role: 'organizationadmin', items: [dashboardItem, platformsItem], ...options }, fakeHosting(server, overrides)),
  );
  return view;
}

const addButton = () => screen.findByRole('button', { name: 'Add configuration' });
const provider = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name: new RegExp(`^${name}`) });
async function startAdd(name = 'Custom SMTP') {
  fireEvent.click(await addButton());
  fireEvent.click(provider(name));
}
const field = (label: string | RegExp) => within(screen.getByRole('dialog')).getByLabelText(label) as HTMLInputElement;
const type = (label: string | RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const sentBodies = (calls: RecordedCall[], method: string) =>
  calls.filter((call) => call.init.method === method).map((call) => JSON.parse(String(call.init.body)) as Record<string, unknown>);

async function fillNew() {
  await startAdd();
  type('Configuration name', 'Main');
  type('SMTP server', 'smtp.example.com');
  type('User name', 'mailer@example.com');
  type('Password', 'mail-secret');
  type('Sender name', 'Alpha Soap');
  type('Sender email', 'news@example.com');
}

const submit = () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Add configuration|Save changes/ }));

describe('the email hosting page', () => {
  it('names the product, and says when there is nothing yet', async () => {
    await open();

    expect(await screen.findByRole('heading', { level: 1, name: 'Email delivery settings' })).toBeTruthy();
    expect(await screen.findByText('No email hosting yet for Alpha Soap. Add the SMTP details of your email provider.')).toBeTruthy();
    expect(screen.getByText('Alpha Soap').closest('p')?.textContent).toBe('Product: Alpha Soap');
  });

  it('lists each configuration with its server, sender and which one is the default, and never a password', async () => {
    await open({
      items: [config('Main', { isDefault: true, replyTo: 'help@example.com' }), config('Backup', { port: 465, security: 'ssltls' })],
    });

    const list = await screen.findByRole('list', { name: 'Email hosting configurations' });
    const [main, backup] = within(list).getAllByRole('listitem');
    expect(within(main!).getByText('Default')).toBeTruthy();
    expect(within(main!).getByText('smtp.example.com:587 · STARTTLS')).toBeTruthy();
    expect(within(main!).getByText('Alpha Soap <news@example.com>')).toBeTruthy();
    expect(within(main!).getByText('help@example.com')).toBeTruthy();
    expect(within(main!).queryByRole('button', { name: 'Make Main the default' })).toBeNull();
    expect(within(backup!).getByText('smtp.example.com:465 · SSL/TLS')).toBeTruthy();
    expect(within(backup!).queryByText('Default')).toBeNull();
    expect(screen.queryByText(/password/i)).toBeNull();
  });

  it('adds a configuration, sending the password once', async () => {
    const { fetchFn } = await open();
    await fillNew();
    expect(field('Password').getAttribute('autocomplete')).toBe('new-password');
    expect(field('Use as the default for campaigns').checked).toBe(true);
    expect(field('Use as the default for campaigns').disabled).toBe(true);

    submit();

    expect(await screen.findByText('Added Main.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('heading', { level: 2, name: 'Main' })).toBeTruthy();
    expect(sentBodies(fetchFn.calls, 'POST')).toEqual([
      {
        workspaceId: 'w1',
        name: 'Main',
        host: 'smtp.example.com',
        port: 587,
        security: 'starttls',
        username: 'mailer@example.com',
        password: 'mail-secret',
        fromName: 'Alpha Soap',
        fromEmail: 'news@example.com',
        replyTo: null,
        isDefault: false,
      },
    ]);
  });

  it('offers the two ways to send, and only the customer’s own SMTP can be used', async () => {
    await open();
    await addButton();

    const customer = screen.getByRole('region', { name: 'Customer SMTP' });
    expect(within(customer).getByText('Available')).toBeTruthy();
    expect(within(within(customer).getByRole('list', { name: 'Supported providers' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Hostinger',
      'cPanel',
      'Google Workspace',
      'Microsoft 365',
      'Custom SMTP',
    ]);

    const managed = screen.getByRole('region', { name: 'JustMakeIt SMTP' });
    expect(within(managed).getByText('Coming soon')).toBeTruthy();
    expect(within(managed).getByText('Managed sending infrastructure')).toBeTruthy();
    expect(within(managed).getByRole('button', { name: 'Not available yet' }).hasAttribute('disabled')).toBe(true);
  });

  it('asks for the provider first, and fills in the usual settings of the one chosen', async () => {
    await open();
    fireEvent.click(await addButton());

    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Choose your email provider' })).toBeTruthy();
    expect(within(screen.getByRole('dialog')).queryByLabelText('SMTP server')).toBeNull();

    fireEvent.click(provider('Hostinger'));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Add email hosting' })).toBeTruthy();
    expect(field('SMTP server').value).toBe('smtp.hostinger.com');
    expect(field('Port').value).toBe('465');
    expect((field('Encryption') as unknown as HTMLSelectElement).value).toBe('ssltls');
    expect(within(screen.getByRole('dialog')).getByText('Hostinger')).toBeTruthy();

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change provider' }));
    fireEvent.click(provider('Google Workspace'));
    expect(field('SMTP server').value).toBe('smtp.gmail.com');
    expect(field('Port').value).toBe('587');
    expect((field('Encryption') as unknown as HTMLSelectElement).value).toBe('starttls');
  });

  it('leaves the server empty for cPanel and custom, but keeps one the person typed', async () => {
    await open();
    await startAdd('cPanel');
    expect(field('SMTP server').value).toBe('');
    expect(field('SMTP server').placeholder).toBe('mail.yourdomain.com');
    expect(field('Port').value).toBe('465');

    type('SMTP server', 'mail.alpha.example');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change provider' }));
    fireEvent.click(provider('Custom SMTP'));
    expect(field('SMTP server').value).toBe('mail.alpha.example');

    // Back from a provider with a usual server: that one is cleared, it was never the person's own.
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change provider' }));
    fireEvent.click(provider('Microsoft 365'));
    expect(field('SMTP server').value).toBe('smtp.office365.com');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change provider' }));
    fireEvent.click(provider('Custom SMTP'));
    expect(field('SMTP server').value).toBe('');
    expect(field('Port').value).toBe('587');
  });

  it('sends what was filled in for the provider, with no provider field, and shows the provider on the card', async () => {
    const { fetchFn } = await open();
    await startAdd('Hostinger');
    type('Configuration name', 'Main');
    type('User name', 'mailer@example.com');
    type('Password', 'mail-secret');
    type('Sender name', 'Alpha Soap');
    type('Sender email', 'news@example.com');
    submit();

    expect(await screen.findByText('Added Main.')).toBeTruthy();
    expect(sentBodies(fetchFn.calls, 'POST')[0]).toMatchObject({ host: 'smtp.hostinger.com', port: 465, security: 'ssltls' });
    expect(Object.keys(sentBodies(fetchFn.calls, 'POST')[0]!)).not.toContain('provider');
  });

  it('opens a saved configuration on its form, with the provider its server belongs to', async () => {
    await open({ items: [config('Main', { isDefault: true, host: 'smtp.gmail.com' }), config('Other', { host: 'mail.alpha.example' })] });
    const list = await screen.findByRole('list', { name: 'Email hosting configurations' });
    const [main, other] = within(list).getAllByRole('listitem');
    expect(within(main!).getByText('Google Workspace')).toBeTruthy();
    expect(within(other!).queryByText('Provider')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Main' }));
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Edit email hosting' })).toBeTruthy();
    expect(within(screen.getByRole('dialog')).getByText('Google Workspace')).toBeTruthy();
    expect(field('SMTP server').value).toBe('smtp.gmail.com');
  });

  it('moves the port with the encryption, unless the port was typed', async () => {
    await open();
    await startAdd();

    fireEvent.change(field('Encryption'), { target: { value: 'ssltls' } });
    expect(field('Port').value).toBe('465');

    type('Port', '2525');
    fireEvent.change(field('Encryption'), { target: { value: 'starttls' } });
    expect(field('Port').value).toBe('2525');
  });

  it('says what is missing, and sends nothing', async () => {
    const { fetchFn } = await open();
    await startAdd();

    submit();
    expect(screen.getByRole('alert').textContent).toBe('Give this configuration a name.');
    expect(document.activeElement).toBe(field('Configuration name'));

    type('Configuration name', 'Main');
    type('SMTP server', 'http://smtp.example.com');
    submit();
    expect(screen.getByRole('alert').textContent).toContain('without http://');
    expect(fetchFn.calls.map(requestLine)).not.toContain('POST /v1/email/hosting');
  });

  it('edits without asking for the password again, and leaves it out', async () => {
    const { fetchFn } = await open({ items: [config('Main', { isDefault: true })] });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Main' }));
    expect(field('Password').value).toBe('');
    expect(screen.getByText('Leave empty to keep the saved password.')).toBeTruthy();

    type('Configuration name', 'Primary');
    submit();

    expect(await screen.findByText('Saved Primary.')).toBeTruthy();
    expect(sentBodies(fetchFn.calls, 'PUT')[0]).toMatchObject({ name: 'Primary', password: null });
  });

  it('asks for the password again when the server changes', async () => {
    const { fetchFn } = await open({ items: [config('Main', { isDefault: true })] });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Main' }));

    type('SMTP server', 'smtp.other.example');
    expect(screen.getByText('The server, port or user name changed, so enter the password again.')).toBeTruthy();
    submit();

    expect(screen.getByRole('alert').textContent).toBe('Enter the password again: the server, port or user name changed.');
    expect(fetchFn.calls.map(requestLine)).not.toContain('PUT /v1/email/hosting/h-Main');

    type('Password', 'typed-again');
    submit();
    expect(await screen.findByText('Saved Main.')).toBeTruthy();
  });

  it('keeps the form, with the reason, when the server refuses', async () => {
    await open({ items: [] }, { 'POST /v1/email/hosting': () => jsonResponse(409, { code: 'email_host_exists' }) });
    await fillNew();

    submit();

    expect((await screen.findByRole('alert')).textContent).toBe('There is already a configuration with that name.');
    expect(field('Password').value).toBe('mail-secret');
    expect(document.activeElement).toBe(field('Configuration name'));
  });

  it('does not close on Escape once something was typed, so it is not lost', async () => {
    await open();
    await startAdd();
    type('Configuration name', 'Main');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('makes another one the default without touching its password', async () => {
    const { fetchFn } = await open({ items: [config('Main', { isDefault: true }), config('Backup')] });

    fireEvent.click(await screen.findByRole('button', { name: 'Make Backup the default' }));

    expect(await screen.findByText('Backup is now the default.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Make Backup the default' })).toBeNull());
    expect(sentBodies(fetchFn.calls, 'PUT')[0]).toMatchObject({ isDefault: true, password: null, host: 'smtp.example.com' });
  });

  it('deletes only after asking', async () => {
    const { fetchFn } = await open({ items: [config('Main', { isDefault: true }), config('Backup')] });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Main' }));

    const dialog = screen.getByRole('dialog', { name: 'Delete Main?' });
    expect(within(dialog).getByText('It is the default. The oldest of the others becomes the default.')).toBeTruthy();
    expect(fetchFn.calls.map(requestLine)).not.toContain('DELETE /v1/email/hosting/h-Main');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete configuration' }));

    expect(await screen.findByText('Deleted Main.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('heading', { level: 2, name: 'Main' })).toBeNull());
  });

  it('allows only deleting when Email is not enabled for the organization', async () => {
    await open({ items: [config('Main', { isDefault: true })], emailEnabled: false });

    expect(await screen.findByText(/Email is not enabled for your organization/)).toBeTruthy();
    expect((await addButton()).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Edit Main' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Delete Main' }).hasAttribute('disabled')).toBe(false);
  });

  it('says so when the server cannot store passwords yet', async () => {
    await open({ items: [], passwordStorageReady: false });

    expect(await screen.findByText('No email hosting yet for Alpha Soap.')).toBeTruthy();

    expect(await screen.findByText(/Passwords cannot be saved yet/)).toBeTruthy();
    expect((await addButton()).hasAttribute('disabled')).toBe(true);
  });

  it('changes to another product through the same picker, with nothing of the last one left', async () => {
    await open(
      { items: [config('Main', { isDefault: true })] },
      { 'GET /v1/email/hosting?workspaceId=w2': () => jsonResponse(200, { items: [], emailEnabled: true, passwordStorageReady: true }) },
    );
    await screen.findByRole('heading', { level: 2, name: 'Main' });

    fireEvent.click(screen.getByRole('button', { name: 'Change product' }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Beta Juice' }));

    expect(await screen.findByText(/No email hosting yet for Beta Juice/)).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2, name: 'Main' })).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe('/platforms/email/w2');
  });

  it('says client to an agency', async () => {
    await open({ items: [] }, {}, { businessModel: 'agency' });

    expect(await screen.findByRole('button', { name: 'Change client' })).toBeTruthy();
    expect(screen.getByText('Alpha Soap').closest('p')?.textContent).toBe('Client: Alpha Soap');
  });

  it('says so for a product that is not the organization’s', async () => {
    await open(
      { items: [] },
      { 'GET /v1/email/hosting?workspaceId=nope': () => jsonResponse(404, { code: 'workspace_not_found' }) },
      {},
      '/platforms/email/nope',
    );

    expect((await screen.findByRole('alert')).textContent).toContain('That product was not found.');
    expect(screen.queryByRole('button', { name: 'Add configuration' })).toBeNull();
  });

  it('is never opened without emailhosting.manage, and makes no request', async () => {
    const { fetchFn } = await open({ items: [] }, {}, { permissions: [PERMISSIONS.dashboardView, PERMISSIONS.platformsView, PERMISSIONS.workspacesView] });

    expect(await screen.findByRole('heading', { level: 1, name: 'You do not have access to this page' })).toBeTruthy();
    expect(fetchFn.calls.map(requestLine).some((line) => line.includes('/v1/email/'))).toBe(false);
  });
});
