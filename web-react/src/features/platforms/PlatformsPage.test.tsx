import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/access/permissions';
import { jsonResponse, requestLine } from '@/test/helpers';
import { dashboardItem, memberServer, platformsItem, renderApp, type MemberOptions } from '@/test/renderApp';

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
const platform = (id: string, name: string, isEnabled: boolean, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  description: `About ${name}`,
  iconKey: name.toLowerCase(),
  hasIconImage: false,
  isEnabled,
  ...extra,
});
const withView = [PERMISSIONS.dashboardView, PERMISSIONS.platformsView];

const list = [platform('c1', 'Instagram', true), platform('c2', 'Email', true), platform('c3', 'SMS', false)];

function open(options: MemberOptions = {}, platforms: unknown[] = list, extra = {}) {
  return renderApp(
    '/platforms',
    memberServer({ permissions: withView, items: [dashboardItem, platformsItem], ...options }, { 'GET /v1/platforms': () => jsonResponse(200, platforms), ...extra }),
  );
}

describe('the Platform page', () => {
  it('lists every platform with its name, what it is for, and whether it is enabled', async () => {
    await open();

    expect(await heading('Platforms')).toBeTruthy();
    const grid = await screen.findByRole('list', { name: 'Platforms' });
    const tiles = within(grid).getAllByRole('listitem');
    expect(tiles.map((tile) => within(tile).getByText(/^(Instagram|Email|SMS)$/).textContent)).toEqual(['Instagram', 'Email', 'SMS']);
    expect(within(tiles[0]!).getByText('About Instagram')).toBeTruthy();
    expect(within(tiles[0]!).getByText('Enabled')).toBeTruthy();
    expect(within(tiles[2]!).getByText('Not enabled')).toBeTruthy();
    expect(screen.getByText('2 of 3 enabled')).toBeTruthy();
  });

  it('says Platform in the sidebar, as the server sent it, for every kind of organization', async () => {
    for (const businessModel of ['company', 'agency', 'creator'] as const) {
      const { unmount } = await open({ businessModel, role: businessModel === 'creator' ? 'contentwriter' : 'organizationadmin' });
      await heading('Platforms');

      const link = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Platform' });
      expect(link.getAttribute('href')).toBe('/platforms');
      expect(link.getAttribute('aria-current')).toBe('page');
      unmount();
    }
  });

  it('draws an uploaded icon from the member address, and a built-in one from its strokes', async () => {
    const { container } = await open({}, [platform('c1', 'Telegram', false, { iconKey: null, hasIconImage: true }), platform('c2', 'Email', true)]);
    await screen.findByText('Telegram');

    const images = container.querySelectorAll('img.channel-image');
    expect(images).toHaveLength(1);
    expect(images[0]?.getAttribute('src')).toBe('/v1/platforms/c1/icon');
    expect(container.querySelectorAll('svg.channel-icon')).toHaveLength(1);
    expect(container.innerHTML).not.toContain('/v1/site/');
  });

  it('is read only without emailhosting.manage: no button, no switch, no form', async () => {
    await open();
    await screen.findByText('Instagram');

    const main = screen.getByRole('main');
    expect(within(main).queryAllByRole('button')).toHaveLength(0);
    expect(within(main).queryAllByRole('switch')).toHaveLength(0);
    expect(main.querySelector('form')).toBeNull();
  });

  it('says so when there are no platforms', async () => {
    await open({}, []);

    expect(await screen.findByText('There are no platforms yet.')).toBeTruthy();
    expect(screen.queryByText(/enabled$/)).toBeNull();
  });

  it('says so when the list cannot be loaded, and loads it on Try again', async () => {
    let failing = true;
    await open({}, [], { 'GET /v1/platforms': () => (failing ? jsonResponse(500, {}) : jsonResponse(200, list)) });

    expect((await screen.findByRole('alert')).textContent).toContain('The platforms could not be loaded.');

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Instagram')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says what a refusal means', async () => {
    await open({}, [], { 'GET /v1/platforms': () => jsonResponse(403, { code: 'insufficient_permission' }) });

    expect((await screen.findByRole('alert')).textContent).toContain('Your role cannot see the platforms.');
  });
});

describe('opening a platform', () => {
  const manage = [PERMISSIONS.dashboardView, PERMISSIONS.platformsView, PERMISSIONS.workspacesView, PERMISSIONS.emailHostingManage];
  const channels = [platform('c1', 'Instagram', true), platform('c2', 'Email', true), platform('c3', 'SMS', false)];
  const workspaces = [
    { id: 'w1', name: 'Alpha Soap', createdAt: '2026-03-05T10:30:00Z' },
    { id: 'w2', name: 'Beta Juice', createdAt: '2026-03-06T10:30:00Z' },
  ];

  function openWith(options: MemberOptions = {}, list: unknown[] = workspaces) {
    return open({ permissions: manage, role: 'organizationadmin', ...options }, channels, {
      'GET /v1/workspaces': () => jsonResponse(200, list),
      'GET /v1/email/hosting?workspaceId=w1': () => jsonResponse(200, { items: [], emailEnabled: true, passwordStorageReady: true }),
      'GET /v1/email/hosting?workspaceId=w2': () => jsonResponse(200, { items: [], emailEnabled: true, passwordStorageReady: true }),
    });
  }

  it('makes only the enabled platforms openable', async () => {
    await openWith();

    expect(await screen.findByRole('button', { name: 'Set up Email' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Set up Instagram' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Set up SMS' })).toBeNull();
    expect(screen.getByText('Choose an enabled platform to set it up.')).toBeTruthy();
  });

  it.each([
    ['company', 'product', 'Products'],
    ['agency', 'client', 'Clients'],
  ] as const)('asks a %s for a %s in a dialog, and reads the list only then', async (businessModel, word, many) => {
    const { fetchFn } = await openWith({ businessModel });
    await screen.findByRole('button', { name: 'Set up Email' });
    expect(fetchFn.calls.map(requestLine)).not.toContain('GET /v1/workspaces');

    fireEvent.click(screen.getByRole('button', { name: 'Set up Email' }));

    const dialog = await screen.findByRole('dialog', { name: `Select a ${word}` });
    expect(within(dialog).getByText(`Which ${word} do you want to set up Email for?`)).toBeTruthy();
    const choices = await within(dialog).findByRole('list', { name: many });
    expect(within(choices).getAllByRole('button').map((button) => button.textContent)).toEqual(['Alpha Soap', 'Beta Juice']);
  });

  it('goes to the email hosting of the one chosen', async () => {
    await openWith();
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Email' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Beta Juice' }));

    expect(await heading('Email delivery settings')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/platforms/email/w2');
    expect(screen.queryByRole('dialog')).toBeNull();
    // The sidebar still marks Platform.
    const link = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Platform' });
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('says a platform other than Email is coming soon, after the product is chosen', async () => {
    await openWith();
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Instagram' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Alpha Soap' }));

    expect(await screen.findByText('Instagram is coming soon for Alpha Soap. Only Email can be set up right now.')).toBeTruthy();
    // Nothing is left to select, so the dialog is no longer titled as if there were.
    expect(screen.getByRole('dialog', { name: 'Instagram' })).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/platforms');

    fireEvent.click(screen.getByRole('button', { name: 'Choose another product' }));
    expect(screen.getByRole('button', { name: 'Beta Juice' })).toBeTruthy();
  });

  it('asks an individual creator nothing: their one workspace is opened', async () => {
    await openWith({ businessModel: 'creator', role: 'contentwriter' }, [workspaces[0]]);

    fireEvent.click(await screen.findByRole('button', { name: 'Set up Email' }));

    expect(await heading('Email delivery settings')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/platforms/email/w1');
    expect(screen.queryByRole('button', { name: 'Change workspace' })).toBeNull();
  });

  it('points to the Workspaces page when there is nothing to choose', async () => {
    await openWith({}, []);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Email' }));

    expect((await screen.findByRole('link', { name: 'Add one first.' })).getAttribute('href')).toBe('/workspaces');
  });

  it('closes on the × button without going anywhere', async () => {
    await openWith();
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Email' }));
    await screen.findByRole('dialog');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('location').textContent).toBe('/platforms');
  });
});

describe('the permission that guards the Platform page', () => {
  it('shows the no-access page instead, makes no request, and has no link, for a person without platforms.view', async () => {
    const { fetchFn } = await renderApp(
      '/platforms',
      memberServer({ permissions: [PERMISSIONS.dashboardView], items: [dashboardItem] }, { 'GET /v1/platforms': () => jsonResponse(200, list) }),
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'You do not have access to this page' })).toBeTruthy();
    expect(fetchFn.calls.map(requestLine)).not.toContain('GET /v1/platforms');
    expect(screen.queryByText('Instagram')).toBeNull();
    expect(within(screen.getByRole('navigation', { name: 'Main' })).queryByRole('link', { name: 'Platform' })).toBeNull();
  });

  it('does not let another permission stand in for it', async () => {
    const { fetchFn } = await renderApp(
      '/platforms',
      memberServer(
        { permissions: [PERMISSIONS.dashboardView, PERMISSIONS.workspacesView, PERMISSIONS.dataRead, PERMISSIONS.organizationManage], items: [dashboardItem] },
        { 'GET /v1/platforms': () => jsonResponse(200, list) },
      ),
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'You do not have access to this page' })).toBeTruthy();
    expect(fetchFn.calls.map(requestLine)).not.toContain('GET /v1/platforms');
  });

  it('shows the page, and reads the platforms once, for a person who holds it', async () => {
    const { fetchFn } = await open();

    expect(await heading('Platforms')).toBeTruthy();
    await screen.findByText('Instagram');
    expect(fetchFn.calls.map(requestLine).filter((line) => line === 'GET /v1/platforms')).toHaveLength(1);
  });
});
