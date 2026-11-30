import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/access/permissions';
import { jsonResponse, requestLine } from '@/test/helpers';
import { memberServer, renderApp, workspacesItem, type MemberOptions } from '@/test/renderApp';

const heading = (name: string | RegExp) => screen.findByRole('heading', { level: 1, name });
const workspace = (id: string, name: string) => ({ id, name, createdAt: '2026-03-05T10:30:00Z' });
const withCreate = [PERMISSIONS.dashboardView, PERMISSIONS.workspacesView, PERMISSIONS.workspacesCreate, PERMISSIONS.dataRead];

function open(options: MemberOptions, workspaces = [workspace('w1', 'Main')], extra = {}) {
  return renderApp('/workspaces', memberServer(options, { 'GET /v1/workspaces': () => jsonResponse(200, workspaces), ...extra }));
}

describe('the workspaces page', () => {
  it('lists the workspaces with a count and the date they were created', async () => {
    await open({ permissions: withCreate }, [workspace('w1', 'Main'), workspace('w2', 'Spring launch')]);

    expect(await heading('Products')).toBeTruthy();
    expect(await screen.findByText('Spring launch')).toBeTruthy();
    expect(screen.getByText('2 products')).toBeTruthy();
    expect(screen.getAllByText('Created Mar 5, 2026')).toHaveLength(2);
  });

  it('words the page for the kind of organization', async () => {
    await open({ businessModel: 'agency', permissions: withCreate }, [workspace('w1', 'Acme Ltd')]);

    expect(await heading('Clients')).toBeTruthy();
    expect(await screen.findByText('1 client')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Add a client' })).toBeTruthy();
  });

  it('shows the add form to a person who holds workspaces.create', async () => {
    await open({ permissions: withCreate });

    expect(await screen.findByRole('heading', { name: 'Add a product' })).toBeTruthy();
  });

  it('does not render the add form at all for a person who lacks workspaces.create', async () => {
    await open({ permissions: [PERMISSIONS.dashboardView, PERMISSIONS.workspacesView] });
    await screen.findByText('Main');

    expect(screen.queryByRole('heading', { name: 'Add a product' })).toBeNull();
    expect(screen.queryByLabelText(/New product name/)).toBeNull();
  });

  it('does not offer a second workspace to an individual creator, even with the permission', async () => {
    await open({ businessModel: 'creator', role: 'contentwriter', permissions: withCreate });
    await screen.findByText('Main');

    expect(screen.queryByRole('heading', { name: /Add a/ })).toBeNull();
  });

  it('asks for a name before it sends anything', async () => {
    const { fetchFn } = await open({ permissions: withCreate });
    await screen.findByRole('heading', { name: 'Add a product' });

    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));

    expect(screen.getByRole('alert').textContent).toBe('Enter a name for the product.');
    expect(document.activeElement).toBe(screen.getByLabelText('New product name'));
    expect(fetchFn.calls.map(requestLine)).not.toContain('POST /v1/workspaces');
  });

  it('adds a workspace and reads the list again', async () => {
    let workspaces = [workspace('w1', 'Main')];
    const { fetchFn } = await renderApp(
      '/workspaces',
      memberServer({ permissions: withCreate }, {
        'GET /v1/workspaces': () => jsonResponse(200, workspaces),
        'POST /v1/workspaces': (call) => {
          workspaces = [...workspaces, workspace('w2', JSON.parse(call.init.body as string).name)];
          return jsonResponse(201, workspaces[1]);
        },
      }),
    );
    await screen.findByText('Main');

    fireEvent.change(screen.getByLabelText('New product name'), { target: { value: '  Spring launch ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));

    expect(await screen.findByText('Spring launch')).toBeTruthy();
    expect(screen.getByText('2 products')).toBeTruthy();
    expect(fetchFn.calls.map(requestLine).filter((line) => line === 'GET /v1/workspaces')).toHaveLength(2);
  });

  it('tells the person when the server refuses, and lets them try again', async () => {
    await open({ permissions: withCreate }, [workspace('w1', 'Main')], { 'POST /v1/workspaces': () => jsonResponse(403, { code: 'insufficient_permission' }) });
    await screen.findByRole('heading', { name: 'Add a product' });

    fireEvent.change(screen.getByLabelText('New product name'), { target: { value: 'Another' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add product' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Your role cannot add products.'));
    expect((screen.getByRole('button', { name: 'Add product' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says so when the list cannot be loaded, and loads it on Try again', async () => {
    let failing = true;
    await renderApp(
      '/workspaces',
      memberServer({}, { 'GET /v1/workspaces': () => (failing ? jsonResponse(500, {}) : jsonResponse(200, [workspace('w1', 'Main')])) }),
    );

    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be loaded/);

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Main')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('deleting and restoring', () => {
  const withDelete = [...withCreate, PERMISSIONS.workspacesDelete];
  const gone = (id: string, name: string) => ({ ...workspace(id, name), deletedAt: '2026-04-02T09:00:00Z' });

  /** A server that holds both lists and moves a workspace between them, with whatever the preview and the delete should say. */
  function store(options: { scheduled?: number; publishing?: number; refuse?: Response } = {}) {
    let live = [workspace('w1', 'Main'), workspace('w2', 'Spring launch')];
    let deleted: ReturnType<typeof gone>[] = [];
    const routes = {
      'GET /v1/workspaces': () => jsonResponse(200, live),
      'GET /v1/workspaces/deleted': () => jsonResponse(200, deleted),
      'GET /v1/workspaces/w2/deletion': () => jsonResponse(200, { scheduledPosts: options.scheduled ?? 0, publishingPosts: options.publishing ?? 0 }),
      'DELETE /v1/workspaces/w2': () => {
        if (options.refuse) {
          return options.refuse.clone();
        }
        live = live.filter((entry) => entry.id !== 'w2');
        deleted = [gone('w2', 'Spring launch')];
        return jsonResponse(200, { unscheduledPosts: options.scheduled ?? 0 });
      },
      'POST /v1/workspaces/w2/restore': () => {
        live = [workspace('w1', 'Main'), workspace('w2', 'Spring launch')];
        deleted = [];
        return jsonResponse(204);
      },
    };
    return routes;
  }

  const start = (options: Parameters<typeof store>[0] = {}, member: MemberOptions = { permissions: withDelete }) =>
    renderApp('/workspaces', memberServer(member, store(options)));

  const askToDelete = async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Spring launch' }));
    return screen.findByRole('dialog');
  };

  const confirmButton = (dialog: HTMLElement, word = 'product') =>
    within(dialog).getByRole('button', { name: `Delete ${word}` }) as HTMLButtonElement;

  it('offers no delete and asks for no deleted list without workspaces.delete', async () => {
    const { fetchFn } = await start({}, { permissions: withCreate });
    await screen.findByText('Spring launch');

    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(fetchFn.calls.map(requestLine)).not.toContain('GET /v1/workspaces/deleted');
  });

  it('offers nothing to an individual creator, even with the permission', async () => {
    const { fetchFn } = await start({}, { businessModel: 'creator', role: 'contentwriter', permissions: withDelete });
    await screen.findByText('Spring launch');

    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    expect(fetchFn.calls.map(requestLine)).not.toContain('GET /v1/workspaces/deleted');
  });

  it('keeps the last one, and says why', async () => {
    await open({ permissions: withDelete }, [workspace('w1', 'Main')], { 'GET /v1/workspaces/deleted': () => jsonResponse(200, []) });
    await screen.findByText('Main');

    expect(screen.queryByRole('button', { name: 'Delete Main' })).toBeNull();
    expect(screen.getByText('You need at least one product, so the last one cannot be deleted.')).toBeTruthy();
  });

  it('asks first, and backing out deletes nothing', async () => {
    const { fetchFn } = await start();
    const dialog = await askToDelete();

    expect(within(dialog).getByRole('heading', { name: 'Delete Spring launch?' })).toBeTruthy();
    expect(within(dialog).getByText(/you can restore the product later/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchFn.calls.map(requestLine)).not.toContain('DELETE /v1/workspaces/w2');
  });

  it('says how many scheduled posts will go back to draft, then deletes and says what happened', async () => {
    const { fetchFn } = await start({ scheduled: 2 });
    const dialog = await askToDelete();

    expect(await within(dialog).findByText('2 scheduled posts')).toBeTruthy();
    expect(dialog.textContent).toContain('will go back to draft and will not be published. After a restore, schedule them again.');
    fireEvent.click(confirmButton(dialog));

    expect(await screen.findByText('Deleted Spring launch. 2 scheduled posts went back to draft.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchFn.calls.map(requestLine)).toContain('DELETE /v1/workspaces/w2');
    expect(await screen.findByRole('heading', { name: 'Deleted products' })).toBeTruthy();
    expect(screen.getByText('Deleted Apr 2, 2026')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('1 product')).toBeTruthy());
  });

  it('restores a deleted one', async () => {
    const { fetchFn } = await start();
    const dialog = await askToDelete();
    await waitFor(() => expect(confirmButton(dialog).disabled).toBe(false));
    fireEvent.click(confirmButton(dialog));

    fireEvent.click(await screen.findByRole('button', { name: 'Restore Spring launch' }));

    expect(await screen.findByText('Restored Spring launch.')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('2 products')).toBeTruthy());
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Deleted products' })).toBeNull());
    expect(fetchFn.calls.map(requestLine)).toContain('POST /v1/workspaces/w2/restore');
  });

  it('cannot delete while a post is being published', async () => {
    await start({ publishing: 1 });
    const dialog = await askToDelete();

    expect(await within(dialog).findByText('A post is being published right now. Try again in a few minutes.')).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
  });

  it('shows the server reason when it refuses, and keeps the card', async () => {
    await start({ refuse: jsonResponse(409, { code: 'last_workspace' }) });
    const dialog = await askToDelete();
    await waitFor(() => expect(confirmButton(dialog).disabled).toBe(false));
    fireEvent.click(confirmButton(dialog));

    expect((await within(dialog).findByRole('alert')).textContent).toBe('You need at least one product, so the last one cannot be deleted.');
    expect(screen.getByRole('button', { name: 'Delete Spring launch', hidden: true })).toBeTruthy();
  });

  it('keeps the delete button off when the check fails', async () => {
    await renderApp(
      '/workspaces',
      memberServer({ permissions: withDelete }, { ...store(), 'GET /v1/workspaces/w2/deletion': () => jsonResponse(500, {}) }),
    );
    const dialog = await askToDelete();

    expect((await within(dialog).findByRole('alert')).textContent).toMatch(/could not be deleted/);
    expect(confirmButton(dialog).disabled).toBe(true);
  });

  it.each([
    [{ code: 'workspace_not_found' }, 'This product was already deleted.'],
    // A server that does not have the route answers 404 too, and must not be read as "already deleted".
    [undefined, 'The product could not be deleted. Try again in a moment.'],
  ])('says "already deleted" only when the server says so (404 %j)', async (body, message) => {
    await renderApp(
      '/workspaces',
      memberServer({ permissions: withDelete }, { ...store(), 'GET /v1/workspaces/w2/deletion': () => jsonResponse(404, body) }),
    );
    const dialog = await askToDelete();

    expect((await within(dialog).findByRole('alert')).textContent).toBe(message);
  });

  it('uses the words of an agency', async () => {
    await start({}, { businessModel: 'agency', permissions: withDelete });
    const dialog = await askToDelete();

    expect(confirmButton(dialog, 'client')).toBeTruthy();
    expect(dialog.textContent).toContain('you can restore the client later');
  });
});

describe('the words for the kind of organization', () => {
  const sidebarLink = () => within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: /Products|Clients|Workspaces|Brands/ });
  const items = [workspacesItem];

  it('says Products in the sidebar and on the page for a company', async () => {
    await open({ permissions: withCreate, items });

    expect(await heading('Products')).toBeTruthy();
    expect(sidebarLink().textContent).toBe('Products');
    expect(document.title).toMatch(/Products/);
  });

  it('says Clients in the sidebar and on the page for an agency', async () => {
    await open({ businessModel: 'agency', permissions: withCreate, items });

    expect(await heading('Clients')).toBeTruthy();
    expect(sidebarLink().textContent).toBe('Clients');
    expect(screen.getByText('The clients of Northwind Foods.')).toBeTruthy();
  });

  it('keeps Workspaces in the sidebar for an individual creator', async () => {
    await open({ businessModel: 'creator', role: 'contentwriter', permissions: withCreate, items });

    expect(await heading('Your workspace')).toBeTruthy();
    expect(sidebarLink().textContent).toBe('Workspaces');
  });

  it('keeps a label the Site admin renamed', async () => {
    await open({ permissions: withCreate, items: [{ ...workspacesItem, label: 'Brands' }] });

    await heading('Products');
    expect(sidebarLink().textContent).toBe('Brands');
  });

  it('words the errors with the word of the organization', async () => {
    await open({ businessModel: 'agency', permissions: withCreate }, [workspace('w1', 'Main')], { 'POST /v1/workspaces': () => jsonResponse(403, { code: 'insufficient_permission' }) });
    await screen.findByRole('heading', { name: 'Add a client' });

    fireEvent.change(screen.getByLabelText('New client name'), { target: { value: 'Another' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add client' }));

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Your role cannot add clients.'));
  });
});
