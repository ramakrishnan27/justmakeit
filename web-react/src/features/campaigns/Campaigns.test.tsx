import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RichDoc } from '@/api/content';
import { PERMISSIONS } from '@/access/permissions';
import { docFromText, plainText } from '@/features/content/richText/doc';
import { campaign, campaignPermissions, campaignServer } from '@/test/campaigns';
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
  const progress = { sent: 1, failed: 0, waiting: 4, tracked: 0, opened: 0, clicked: 0, problem: null, detail: null };
  const refused = { sent: 0, failed: 0, waiting: 2, tracked: 0, opened: 0, clicked: 0, problem: 'authentication_failed', detail: '535 bad credentials' };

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
    // Not yet sent to everybody, so it can still be edited; its time and its product or client wait for the draft.
    expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(false);
    expect(screen.getByLabelText('Date').matches(':disabled')).toBe(true);
    click('Back to draft');
    await waitFor(() => expect(screen.getByLabelText('Date').matches(':disabled')).toBe(false));
  });

  describe('who opened it', () => {
    const tracked = { sent: 4, failed: 0, waiting: 0, tracked: 4, opened: 3, clicked: 1, problem: null, detail: null };

    it('shows how many opened and clicked in the list, as a link to the log', async () => {
      await open('/campaigns', { campaigns: [campaign('c1', { status: 'sent', send: tracked })] });
      await screen.findByRole('link', { name: 'Campaign c1' });

      const line = screen.getByTestId('engagement');
      expect(line.textContent).toBe('Opened 3 of 4 (75%) · Clicked 1 (25%)');
      expect(within(line).getByRole('link').getAttribute('href')).toBe('/campaigns/c1/log');
    });

    it('is plain text for someone who may not see the log (it names recipients)', async () => {
      await open('/campaigns', {
        campaigns: [campaign('c1', { status: 'sent', send: tracked })],
        permissions: without(PERMISSIONS.contactsView),
      });
      await screen.findByRole('link', { name: 'Campaign c1' });

      const line = screen.getByTestId('engagement');
      expect(line.textContent).toBe('Opened 3 of 4 (75%) · Clicked 1 (25%)');
      expect(within(line).queryByRole('link')).toBeNull();
    });

    it('says when the mails carried no tracking, and says nothing when nothing was sent', async () => {
      await open('/campaigns', {
        campaigns: [
          campaign('c1', { status: 'sent', send: { ...tracked, tracked: 0, opened: 0, clicked: 0 } }),
          campaign('c2', { status: 'sending', send: { ...tracked, sent: 0, waiting: 4, tracked: 0, opened: 0, clicked: 0 } }),
          campaign('c3'),
        ],
      });
      await screen.findByRole('link', { name: 'Campaign c1' });

      const lines = screen.getAllByTestId('engagement');
      expect(lines.map((line) => line.textContent)).toEqual(['Opens not tracked']);
    });

    it('is under the counts in the editor too', async () => {
      await open('/campaigns/c1', { campaigns: [campaign('c1', { status: 'sent', send: tracked })] });
      await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

      expect(screen.getByText('4 sent')).toBeTruthy();
      expect(screen.getByText('Opened 3 of 4 (75%) · Clicked 1 (25%)')).toBeTruthy();
    });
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
    expect(screen.queryByText('Subject line is required.')).toBeNull();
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

  it('can be edited while scheduled, and the time and the product stay as they are', async () => {
    const { server } = await open('/campaigns/c1', {
      campaigns: [campaign('c1', { status: 'scheduled', scheduledAt: '2027-01-05T09:00:00Z' })],
    });
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

    expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(false);
    expect(screen.getByRole('button', { name: 'Save Campaign' }).matches(':disabled')).toBe(false);
    expect(screen.getByLabelText('Date').matches(':disabled')).toBe(true);
    expect(screen.getByLabelText(/Choose /).matches(':disabled')).toBe(true);

    fireEvent.change(screen.getByLabelText(/Campaign Name/), { target: { value: 'Renamed' } });
    click('Save Campaign');
    expect(await screen.findByText('Campaign saved.')).toBeTruthy();
    expect(server.requests).toContain('PUT /v1/campaigns/c1');

    click('Back to draft');
    await waitFor(() => expect(screen.getByLabelText('Date').matches(':disabled')).toBe(false));
  });

  it.each(['sent', 'sending'] as const)('is read only once %s', async (status) => {
    await open('/campaigns/c1', { campaigns: [campaign('c1', { status, send: { sent: 1, failed: 0, waiting: 0, tracked: 0, opened: 0, clicked: 0, problem: null, detail: null } })] });
    await screen.findByRole('heading', { level: 1, name: 'Email Campaign' });

    expect(screen.getByLabelText(/Campaign Name/).matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Save Campaign' }).matches(':disabled')).toBe(true);
  });

  it('puts Edit in the menu for a draft, a scheduled and a failed campaign, and only Open for one sent or being sent', async () => {
    await open('/campaigns', {
      campaigns: [
        campaign('d1', { status: 'draft' }),
        campaign('s1', { status: 'scheduled', scheduledAt: '2027-01-05T09:00:00Z' }),
        campaign('f1', { status: 'failed' }),
        campaign('t1', { status: 'sent' }),
        campaign('g1', { status: 'sending' }),
      ],
    });
    await screen.findByRole('link', { name: 'Campaign d1' });

    const first = async (id: string) => {
      click(`Actions for Campaign ${id}`);
      const label = screen.getAllByRole('menuitem')[0]?.textContent;
      click(`Actions for Campaign ${id}`);
      return label;
    };
    expect([await first('d1'), await first('s1'), await first('f1'), await first('t1'), await first('g1')]).toEqual([
      'Edit',
      'Edit',
      'Edit',
      'Open',
      'Open',
    ]);
  });
});
