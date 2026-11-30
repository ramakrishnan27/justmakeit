import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/access/permissions';
import { messageForTestFailure } from '@/lib/messages';
import { jsonResponse, requestLine, type Handler } from '@/test/helpers';
import { dashboardItem, memberServer, platformsItem, renderApp } from '@/test/renderApp';
import { readRepositoryFile } from '@/test/repo';

const manage = [PERMISSIONS.dashboardView, PERMISSIONS.platformsView, PERMISSIONS.workspacesView, PERMISSIONS.emailHostingManage];
const config = {
  id: 'h1',
  workspaceId: 'w1',
  name: 'Main mailbox',
  host: 'smtp.example.com',
  port: 465,
  security: 'ssltls',
  username: 'mailer@example.com',
  fromName: 'Alpha Soap',
  fromEmail: 'news@example.com',
  replyTo: null,
  isDefault: true,
  createdAt: '2026-11-30T10:00:00Z',
  updatedAt: '2026-11-30T10:00:00Z',
};
const route = 'POST /v1/email/hosting/h1/test';

function open(answer: Handler = () => jsonResponse(200, { sent: true, failure: null, serverReply: null }), list = {}) {
  return renderApp(
    '/platforms/email/w1',
    memberServer(
      { permissions: manage, role: 'organizationadmin', items: [dashboardItem, platformsItem] },
      {
        'GET /v1/workspaces': () => jsonResponse(200, [{ id: 'w1', name: 'Alpha Soap', createdAt: '2026-03-05T10:30:00Z' }]),
        'GET /v1/email/hosting?workspaceId=w1': () =>
          jsonResponse(200, { items: [config], emailEnabled: true, passwordStorageReady: true, ...list }),
        [route]: answer,
      },
    ),
  );
}

const testButton = () => screen.findByRole('button', { name: 'Test Main mailbox' });
const dialog = () => screen.getByRole('dialog', { name: 'Send a test email' });
const send = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Send test email' }));
const typeAddress = (value: string) => fireEvent.change(within(dialog()).getByLabelText('Send to'), { target: { value } });

async function openDialog(answer?: Handler) {
  const view = await open(answer);
  fireEvent.click(await testButton());
  return view;
}

describe('testing an email hosting configuration', () => {
  it('has a Test button before Edit and Delete', async () => {
    await open();
    await testButton();

    const card = screen.getByRole('list', { name: 'Email hosting configurations' });
    expect(within(card).getAllByRole('button').map((button) => button.textContent)).toEqual(['Test', 'Edit', 'Delete']);
  });

  it('asks where to send it, saying which settings are used', async () => {
    const { fetchFn } = await openDialog();

    expect(within(dialog()).getByText('Uses “Main mailbox”: smtp.example.com:465 · SSL/TLS, from Alpha Soap <news@example.com>.')).toBeTruthy();
    expect(document.activeElement).toBe(within(dialog()).getByLabelText('Send to'));
    expect(fetchFn.calls.map(requestLine)).not.toContain(route);
  });

  it('sends nothing to something that is not an address', async () => {
    const { fetchFn } = await openDialog();

    typeAddress('someone');
    send();

    expect(within(dialog()).getByRole('alert').textContent).toBe('Enter a valid email address to send the test to.');
    expect(fetchFn.calls.map(requestLine)).not.toContain(route);
  });

  it('sends the address only, and says the server took it', async () => {
    const { fetchFn } = await openDialog();

    typeAddress(' someone@example.org ');
    send();

    expect(await within(dialog()).findByText(/^Test email sent to someone@example\.org\./)).toBeTruthy();
    const posts = fetchFn.calls.filter((call) => requestLine(call) === route);
    expect(posts.map((call) => JSON.parse(String(call.init.body)))).toEqual([{ to: 'someone@example.org' }]);
  });

  it('says why a test failed, with what the server said, and lets it be tried again', async () => {
    let answer: unknown = { sent: false, failure: 'authentication_failed', serverReply: '535 5.7.8 authentication failed' };
    await openDialog(() => jsonResponse(200, answer));

    typeAddress('someone@example.org');
    send();

    expect(await within(dialog()).findByText(messageForTestFailure('authentication_failed'))).toBeTruthy();
    expect(within(dialog()).getByText('Details: 535 5.7.8 authentication failed')).toBeTruthy();

    answer = { sent: true, failure: null, serverReply: null };
    send();
    expect(await within(dialog()).findByText(/^Test email sent to/)).toBeTruthy();
    expect(within(dialog()).queryByText(/Details:/)).toBeNull();
  });

  it.each([
    [429, 'too_many_test_emails', 'Too many test emails. Wait a minute, then try again.'],
    [409, 'password_unreadable', 'The saved password cannot be read. Edit the configuration and enter it again.'],
    [409, 'platform_not_enabled', 'Email is not enabled for your organization. Ask the platform administrator.'],
    [500, 'boom', 'The test could not be run. Try again in a moment.'],
  ])('says what a %i %s means', async (status, code, message) => {
    await openDialog(() => jsonResponse(status, { code }));

    typeAddress('someone@example.org');
    send();

    expect(await within(dialog()).findByText(message)).toBeTruthy();
  });

  it('closes on Close', async () => {
    await openDialog();

    fireEvent.click(within(dialog()).getAllByRole('button', { name: 'Close' }).at(-1)!);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    ['Email is not enabled', { emailEnabled: false }],
    ['passwords cannot be read', { passwordStorageReady: false }],
  ])('cannot be started when %s', async (_why, list) => {
    await open(undefined, list);

    expect((await testButton()).hasAttribute('disabled')).toBe(true);
  });

  it('has words for every reason the server can give', () => {
    const service = readRepositoryFile('src/Platform.Email/Services/EmailHostingService.cs');
    const codes = [...service.matchAll(/SmtpFailure\.\w+ => "([a-z_]+)"/g), ...service.matchAll(/_ => "([a-z_]+)"/g)].map((match) => match[1]!);

    expect(codes).toHaveLength(10);
    for (const code of codes) {
      expect(messageForTestFailure(code), code).not.toBe('The test email was not sent.');
    }
  });
});
