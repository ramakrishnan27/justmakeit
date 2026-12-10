import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/access/permissions';
import type { Post } from '@/api/content';
import { allContentPermissions, contentServer, post, rule, target, type ContentServerOptions } from '@/test/content';
import { jsonResponse, type Handler } from '@/test/helpers';
import { calendarItem, dashboardItem, renderApp } from '@/test/renderApp';

// Dates far ahead, so "in the future" stays true however late these run.
const at = (day: number, hour = 9, minute = 0) => new Date(2030, 2, day, hour, minute).toISOString();
const page = '/calendar?date=2030-03-05';

const scheduled = (id: string, day: number, overrides: Partial<Post> = {}) =>
  post(id, { title: `Launch ${id}`, status: 'scheduled', scheduledAt: at(day), platforms: [target('instagram', { publishStatus: 'scheduled' })], ...overrides });
const draft = (id: string, day: number, overrides: Partial<Post> = {}) => post(id, { title: `Idea ${id}`, scheduledAt: at(day, 14), ...overrides });

const permissions = [...allContentPermissions, PERMISSIONS.calendarView];
const workspaces = [
  { id: 'w1', name: 'Alpha Soap', createdAt: '2026-03-05T10:30:00Z' },
  { id: 'w2', name: 'Beta Tea', createdAt: '2026-03-06T10:30:00Z' },
];

function server(options: ContentServerOptions = {}, overrides: Record<string, Handler> = {}) {
  const { member, ...rest } = options;
  return contentServer(
    { permissions, workspaces, ...rest, member: { items: [dashboardItem, calendarItem], ...member } },
    overrides,
  );
}

const location = () => screen.getByTestId('location').textContent;
const cell = (day: string) => document.querySelector(`[data-day="${day}"]`) as HTMLElement;
const panel = () => screen.getByRole('region', { name: /Mar \d+, 2030/ });
const chip = (title: string) => within(screen.getByRole('list', { name: 'Days of the month' })).getByRole('button', { name: new RegExp(title) });

async function open(options: ContentServerOptions = {}, path = page, overrides: Record<string, Handler> = {}) {
  const fake = server(options, overrides);
  const view = await renderApp(path, fake.routes);
  await screen.findByRole('heading', { level: 1, name: 'Content Calendar' });
  await waitFor(() => expect(screen.queryByText('Loading the calendar…')).toBeNull());
  return { ...view, fake };
}

const writes = (requests: string[]) => requests.filter((line) => !line.startsWith('GET '));

describe('the calendar page', () => {
  it('draws the month of the chosen day with each post on its own day', async () => {
    await open({ posts: [scheduled('a', 5), draft('b', 11)] });

    expect(await screen.findByRole('button', { name: 'March 2030, choose a month' })).toBeTruthy();
    await waitFor(() => expect(within(cell('2030-03-05')).getByRole('button', { name: /Launch a, Instagram, Scheduled/ })).toBeTruthy());
    expect(within(cell('2030-03-11')).getByRole('button', { name: /Idea b, Social Post, Draft/ })).toBeTruthy();
    expect(document.title).toBe('Calendar · Platform');
  });

  it('lists the selected day beside the grid, and follows a press on another day', async () => {
    await open({ posts: [scheduled('a', 5), draft('b', 11)] });

    await waitFor(() => expect(within(panel()).getByRole('heading', { name: 'Launch a' })).toBeTruthy());
    expect(within(panel()).getByText('1 post')).toBeTruthy();
    expect(within(panel()).queryByRole('heading', { name: 'Idea b' })).toBeNull();

    fireEvent.click(cell('2030-03-11'));

    await waitFor(() => expect(location()).toBe('/calendar?date=2030-03-11'));
    expect(within(panel()).getByRole('heading', { name: 'Idea b' })).toBeTruthy();
  });

  it('moves between months, weeks and days', async () => {
    const { fake } = await open();

    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(location()).toBe('/calendar?date=2030-04-05'));
    await waitFor(() => expect(fake.requests.filter((line) => line.includes('/v1/content/calendar'))).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: 'Week' }));
    await waitFor(() => expect(screen.getByRole('list', { name: 'Days of the week' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
    await waitFor(() => expect(location()).toBe('/calendar?view=week&date=2030-04-12'));

    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(await screen.findByRole('list', { name: /Hours of/ })).toBeTruthy();
    // The same month was read once: a view of it needs nothing new.
    expect(fake.requests.filter((line) => line.includes('/v1/content/calendar'))).toHaveLength(2);
  });

  it('shows the month it was asked for from the month picker', async () => {
    await open();

    fireEvent.click(await screen.findByRole('button', { name: 'March 2030, choose a month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next year' }));
    fireEvent.click(screen.getByRole('button', { name: 'July 2031' }));

    await waitFor(() => expect(location()).toBe('/calendar?date=2031-07-05'));
  });

  it('narrows by platform, type and status without reading again', async () => {
    const { fake } = await open({
      posts: [scheduled('a', 5), draft('b', 5, { contentType: 'blog_post', platforms: [target('x')] })],
    });
    await waitFor(() => expect(within(panel()).getByText('2 posts')).toBeTruthy());

    // No buttons of their own beside the lists.
    const bar = screen.getByRole('group', { name: 'Filters' });
    expect(within(bar).queryByRole('button', { name: /^(Instagram|Email|Draft|Scheduled|Published|Failed)$/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Status: All Statuses' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Draft' }));
    await waitFor(() => expect(within(panel()).getByText('1 post')).toBeTruthy());
    expect(within(panel()).getByRole('heading', { name: 'Idea b' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Status: Draft' })).toBeTruthy();

    // The list stays open for a second choice.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Scheduled' }));
    await waitFor(() => expect(within(panel()).getByText('2 posts')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Status: 2 statuses' })).toBeTruthy();
    expect(location()).toBe('/calendar?date=2030-03-05&status=draft%2Cscheduled');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('checkbox', { name: 'Draft' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Status: All Statuses' })).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Platform'), { target: { value: 'instagram' } });
    await waitFor(() => expect(within(panel()).queryByRole('heading', { name: 'Idea b' })).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'blog_post' } });
    await waitFor(() => expect(location()).toBe('/calendar?date=2030-03-05&type=blog_post'));
    expect(within(panel()).queryByRole('heading', { name: 'Launch a' })).toBeNull();
    expect(fake.requests.filter((line) => line.includes('/v1/content/calendar'))).toHaveLength(1);
  });

  it.each([
    ['company', 'Product', 'All products'],
    ['agency', 'Client', 'All clients'],
  ] as const)('gives a %s a %s filter that asks the server for that one', async (businessModel, label, all) => {
    const { fake } = await open({
      posts: [scheduled('a', 5), scheduled('b', 5, { workspaceId: 'w2' })],
      member: { businessModel },
    });
    const select = screen.getByLabelText(label);
    await waitFor(() => expect(within(select).getByRole('option', { name: 'Beta Tea' })).toBeTruthy());
    expect(within(select).getByRole('option', { name: all })).toBeTruthy();
    // Each post says whose it is.
    await waitFor(() => expect(within(panel()).getByText(/Instagram · Beta Tea/)).toBeTruthy());

    fireEvent.change(select, { target: { value: 'w2' } });

    await waitFor(() => expect(within(panel()).queryByRole('heading', { name: 'Launch a' })).toBeNull());
    expect(within(panel()).getByRole('heading', { name: 'Launch b' })).toBeTruthy();
    expect(fake.requests.some((line) => line.includes('workspaceId=w2'))).toBe(true);
  });

  it('gives an individual creator no product or client filter', async () => {
    await open({ member: { businessModel: 'creator' } });

    expect(screen.queryByLabelText('Product')).toBeNull();
    expect(screen.queryByLabelText('Client')).toBeNull();
    expect(screen.queryByLabelText('Workspace')).toBeNull();
  });

  it('counts the month per platform, and has no campaign tile for someone who may not see campaigns', async () => {
    await open({ posts: [scheduled('a', 5), scheduled('b', 20)] });

    const stats = screen.getByRole('region', { name: 'Quick Stats – March 2030' });
    await waitFor(() => expect(within(stats).getByText('Instagram posts').closest('li')?.textContent).toContain('2'));
    expect(within(stats).queryByText(/Email campaign/)).toBeNull();
    expect(within(stats).getByRole('img', { name: 'Posts per day in March 2030: 2 posts' })).toBeTruthy();
    expect(within(stats).getByRole('table', { name: 'Days with posts' })).toBeTruthy();
  });
});

describe('moving a post', () => {
  it('schedules a scheduled post again when it is dropped on another day, keeping its time', async () => {
    const { fake } = await open({ posts: [scheduled('a', 5)] });
    await waitFor(() => expect(chip('Launch a').getAttribute('draggable')).toBe('true'));

    fireEvent.dragStart(chip('Launch a'));
    fireEvent.dragOver(cell('2030-03-06'));
    fireEvent.drop(cell('2030-03-06'));

    await waitFor(() => expect(fake.posts[0]?.scheduledAt).toBe(at(6)));
    expect(writes(fake.requests)).toEqual(['POST /v1/content/posts/a/schedule']);
    expect(await screen.findByText(/“Launch a” moved to Wed, Mar 6/)).toBeTruthy();
    await waitFor(() => expect(within(cell('2030-03-06')).getByRole('button', { name: /Launch a/ })).toBeTruthy());
  });

  it('changes only the planned date of a dropped draft', async () => {
    const { fake } = await open({ posts: [draft('b', 5)] });
    await waitFor(() => expect(chip('Idea b')).toBeTruthy());

    fireEvent.dragStart(chip('Idea b'));
    fireEvent.drop(cell('2030-03-08'));

    await waitFor(() => expect(writes(fake.requests)).toEqual(['PUT /v1/content/calendar/posts/b/planned-date']));
    expect(fake.posts[0]?.scheduledAt).toBe(at(8, 14));
    expect(fake.posts[0]?.status).toBe('draft');
  });

  it('refuses a drop in the past and asks nothing of the server', async () => {
    const past = new Date(2020, 0, 6, 9).toISOString();
    const { fake } = await open({ posts: [draft('b', 5, { scheduledAt: past })] }, '/calendar?date=2020-01-06');
    await waitFor(() => expect(chip('Idea b')).toBeTruthy());

    fireEvent.dragStart(chip('Idea b'));
    fireEvent.drop(cell('2020-01-08'));

    expect(await screen.findByText('Choose a time in the future.')).toBeTruthy();
    expect(writes(fake.requests)).toEqual([]);
  });

  it('does not let a published post, or a writer’s scheduled post, be dragged', async () => {
    await open({
      posts: [scheduled('a', 5), post('p', { title: 'Gone out', status: 'published', publishedAt: at(5, 11), platforms: [target('x')] })],
      permissions: permissions.filter((key) => key !== PERMISSIONS.contentStudioPublish),
    });
    await waitFor(() => expect(chip('Launch a')).toBeTruthy());

    expect(chip('Launch a').getAttribute('draggable')).toBe('false');
    expect(chip('Gone out').getAttribute('draggable')).toBe('false');
    expect(within(panel()).queryByRole('button', { name: /^Move/ })).toBeNull();
    expect(within(panel()).queryByRole('button', { name: /^Unschedule/ })).toBeNull();
  });

  it('moves without dragging, from the Move button', async () => {
    const { fake } = await open({ posts: [scheduled('a', 5)] });
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Move “Launch a”' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Move “Launch a”' }));
    const dialog = screen.getByRole('dialog', { name: 'Reschedule post' });
    fireEvent.change(within(dialog).getByLabelText('Date and time'), { target: { value: '2030-03-12T16:45' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule' }));

    await waitFor(() => expect(fake.posts[0]?.scheduledAt).toBe(at(12, 16, 45)));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(location()).toBe('/calendar?date=2030-03-12'));
  });

  it('keeps the dialog and says why when the server refuses', async () => {
    await open({ posts: [scheduled('a', 5)] }, page, {
      'POST /v1/content/posts/a/schedule': () => jsonResponse(409, { code: 'platform_not_enabled', detail: 'No.' }),
    });
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Move “Launch a”' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Move “Launch a”' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Date and time'), { target: { value: '2030-03-12T16:45' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule' }));

    expect(await within(dialog).findByText('One of the platforms is not enabled for your organization.')).toBeTruthy();
  });
});

describe('acting on a post of the day', () => {
  it('deletes a draft after asking', async () => {
    const { fake } = await open({ posts: [draft('b', 5)] });
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Delete “Idea b”' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Delete “Idea b”' }));
    expect(writes(fake.requests)).toEqual([]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(fake.posts).toHaveLength(0));
    await waitFor(() => expect(within(panel()).getByText('Nothing planned for this day.')).toBeTruthy());
  });

  it('offers to take a scheduled post back to a draft, not to delete it', async () => {
    const { fake } = await open({ posts: [scheduled('a', 5)] });
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Unschedule “Launch a”' })).toBeTruthy());
    expect(within(panel()).queryByRole('button', { name: /^Delete/ })).toBeNull();

    fireEvent.click(within(panel()).getByRole('button', { name: 'Unschedule “Launch a”' }));

    await waitFor(() => expect(fake.posts[0]?.status).toBe('draft'));
  });

  it('copies a post to the same day as a draft', async () => {
    const { fake } = await open({ posts: [scheduled('a', 5)] });
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Duplicate “Launch a”' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Duplicate “Launch a”' }));

    await waitFor(() => expect(fake.posts[1]?.scheduledAt).toBe(at(5)));
    expect(fake.posts[1]?.status).toBe('draft');
    await waitFor(() => expect(within(panel()).getByText('2 posts')).toBeTruthy());
  });
});

describe('creating from the calendar', () => {
  async function openDialog(options: ContentServerOptions = {}, overrides: Record<string, Handler> = {}) {
    const view = await open(options, page, overrides);
    fireEvent.click(screen.getByRole('button', { name: 'Create Action' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Post' }));
    const dialog = screen.getByRole('dialog', { name: 'Create New Action' });
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Instagram' })).toBeTruthy());
    return { ...view, dialog };
  }

  const write = (dialog: HTMLElement, text = 'Amazing new features are here!') => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Instagram' }));
    fireEvent.change(within(dialog).getByLabelText('Content'), { target: { value: text } });
  };

  it('offers only a post to someone who may not write campaigns', async () => {
    await open();

    fireEvent.click(screen.getByRole('button', { name: 'Create Action' }));

    expect((screen.getByRole('menuitem', { name: 'Post' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('menuitem', { name: 'Email Campaign' }) as HTMLButtonElement).disabled).toBe(true);
    // Only what the calendar schedules is offered: no custom events.
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Post', 'Email Campaign']);
  });

  it('offers only the platforms the organization has', async () => {
    const { dialog } = await openDialog({ rules: [rule('instagram', 'Instagram'), rule('facebook', 'Facebook', { enabled: false })] });

    expect(within(dialog).queryByRole('button', { name: 'Facebook' })).toBeNull();
  });

  it('writes a post for the chosen day and time and schedules it', async () => {
    const { fake, dialog } = await openDialog();
    expect((within(dialog).getByLabelText('Date') as HTMLInputElement).value).toBe('2030-03-05');
    write(dialog);
    expect(within(dialog).getByText('30/2200 characters')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Product'), { target: { value: 'w2' } });
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '10:30' } });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule Post' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(fake.requests)).toEqual(['POST /v1/content/posts', expect.stringMatching(/^POST \/v1\/content\/posts\/new-\d+\/schedule$/)]);
    expect(fake.bodies[0]?.body).toMatchObject({ workspaceId: 'w2', contentType: 'social_post', scheduledAt: at(5, 10, 30), platforms: [{ platform: 'instagram' }] });
    expect(await screen.findByText(/The post was scheduled for Tue, Mar 5/)).toBeTruthy();
    await waitFor(() => expect(within(panel()).getByText('Amazing new features are here!', { selector: 'h3' })).toBeTruthy());
  });

  it('lets a writer who may not publish save a draft, with no schedule button', async () => {
    const { fake, dialog } = await openDialog({ permissions: permissions.filter((key) => key !== PERMISSIONS.contentStudioPublish) });
    expect(within(dialog).queryByRole('button', { name: 'Schedule Post' })).toBeNull();
    write(dialog);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Draft' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(fake.requests)).toEqual(['POST /v1/content/posts']);
  });

  it('says what is missing before asking the server', async () => {
    const { fake, dialog } = await openDialog();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule Post' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Write some text first.');

    fireEvent.change(within(dialog).getByLabelText('Content'), { target: { value: 'Hello' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule Post' }));
    expect(within(dialog).getByRole('alert').textContent).toBe('Choose at least one platform.');
    expect(writes(fake.requests)).toEqual([]);
  });

  it('does not make a second post when scheduling is tried again after a refusal', async () => {
    let refuse = true;
    const { fake, dialog } = await openDialog({}, {
      'POST /v1/content/posts/new-1/schedule': () => {
        if (refuse) {
          refuse = false;
          return jsonResponse(409, { code: 'platform_not_enabled', detail: 'No.' });
        }
        return jsonResponse(200, {});
      },
    });
    write(dialog);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule Post' }));
    await waitFor(() => expect(within(dialog).getByRole('alert').textContent).toContain('It is saved as a draft.'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule Post' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.posts).toHaveLength(1);
    expect(writes(fake.requests)).toEqual(['POST /v1/content/posts', 'PUT /v1/content/posts/new-1']);
  });

  it('is not offered to someone who may only look', async () => {
    await open({ permissions: [PERMISSIONS.dashboardView, PERMISSIONS.calendarView, PERMISSIONS.contentStudioView], posts: [draft('b', 5)] });
    await waitFor(() => expect(within(panel()).getByRole('link', { name: 'Open “Idea b”' })).toBeTruthy());

    expect(screen.queryByRole('button', { name: 'Create Action' })).toBeNull();
    expect(within(panel()).queryByRole('button', { name: /Move|Duplicate|Delete/ })).toBeNull();
  });
});

describe('who may open the calendar', () => {
  it('never asks for anything without calendar.view', async () => {
    const fake = server({ permissions: allContentPermissions });
    await renderApp(page, fake.routes);

    expect(await screen.findByRole('heading', { level: 1, name: 'You do not have access to this page' })).toBeTruthy();
    expect(fake.requests).toEqual([]);
  });

  it('says so when the person may not see content', async () => {
    const fake = server({}, { });
    await renderApp(
      page,
      new Proxy(fake.routes, {
        get: (routes, key) =>
          typeof key === 'string' && key.startsWith('GET /v1/content/calendar?')
            ? () => jsonResponse(403, { code: 'insufficient_permission' })
            : routes[key as string],
      }),
    );

    expect(await screen.findByText('Your role cannot see content.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});

describe('email campaigns on the calendar', () => {
  const campaignKeys = [PERMISSIONS.campaignsView, PERMISSIONS.campaignsCreate, PERMISSIONS.campaignsSchedule];

  const mailing = (id: string, day: number, status = 'scheduled', workspaceId = 'w1') => ({
    id,
    workspaceId,
    channel: 'email',
    name: `Mailing ${id}`,
    subject: `About ${id}`,
    status,
    at: at(day, 21, 15),
    recipients: 2,
  });

  /** The content fake with the campaign calendar and what it changes in front of it. */
  async function openWithCampaigns(
    campaigns: ReturnType<typeof mailing>[],
    options: ContentServerOptions & { emailEnabled?: boolean; failing?: boolean } = {},
  ) {
    const { emailEnabled = true, failing = false, ...rest } = options;
    const fake = server({ permissions: [...permissions, ...campaignKeys], ...rest });
    const stored = [...campaigns];
    const sent: Array<{ route: string; body: unknown }> = [];
    const find = (path: string) => stored.find((c) => c.id === path.split('/')[3])!;
    const handlers: Array<[RegExp, Handler]> = [
      [
        /^GET \/v1\/campaigns\/calendar\?/,
        (call) => {
          const workspace = new URLSearchParams(call.path.split('?')[1]).get('workspaceId');
          return failing
            ? jsonResponse(500, {})
            : jsonResponse(200, { items: stored.filter((c) => !workspace || c.workspaceId === workspace), truncated: false, emailEnabled });
        },
      ],
      [
        /^PUT \/v1\/campaigns\/[^/]+\/(planned-date|scheduled-time)$/,
        (call) => {
          const body = JSON.parse(String(call.init.body)) as { scheduledAt: string };
          sent.push({ route: `PUT ${call.path}`, body });
          find(call.path).at = body.scheduledAt;
          return new Response(null, { status: 204 });
        },
      ],
      [
        /^POST \/v1\/campaigns\/[^/]+\/unschedule$/,
        (call) => {
          sent.push({ route: `POST ${call.path}`, body: null });
          find(call.path).status = 'draft';
          return jsonResponse(200, {});
        },
      ],
      [
        /^POST \/v1\/campaigns\/[^/]+\/duplicate$/,
        (call) => {
          sent.push({ route: `POST ${call.path}`, body: null });
          const copy = { ...find(call.path), id: 'copy', name: 'Copy', status: 'draft' };
          stored.push(copy);
          return jsonResponse(201, copy);
        },
      ],
      [
        /^DELETE \/v1\/campaigns\/[^/]+$/,
        (call) => {
          sent.push({ route: `DELETE ${call.path}`, body: null });
          stored.splice(stored.indexOf(find(call.path)), 1);
          return new Response(null, { status: 204 });
        },
      ],
    ];
    const asked: string[] = [];
    const routes = new Proxy(fake.routes, {
      get: (target, key) => {
        if (typeof key !== 'string') {
          return undefined;
        }
        const found = handlers.find(([pattern]) => pattern.test(key))?.[1];
        if (found && key.includes('/campaigns/calendar')) {
          asked.push(key);
        }
        return found ?? target[key];
      },
    });
    const view = await renderApp(page, routes);
    await screen.findByRole('heading', { level: 1, name: 'Content Calendar' });
    await waitFor(() => expect(screen.queryByText('Loading the calendar…')).toBeNull());
    return { ...view, fake, stored, sent, asked };
  }

  it('shows a campaign on its day, beside the posts and in the numbers', async () => {
    await openWithCampaigns([mailing('m', 5)], { posts: [scheduled('a', 5)] });

    await waitFor(() => expect(within(cell('2030-03-05')).getByRole('button', { name: /Mailing m, Email campaign, Scheduled/ })).toBeTruthy());
    expect(within(panel()).getByText('1 post, 1 campaign')).toBeTruthy();
    expect(within(panel()).getByText('Email campaign · 2 recipients · Alpha Soap')).toBeTruthy();
    expect(within(panel()).getByRole('link', { name: 'Open “Mailing m”' }).getAttribute('href')).toBe('/campaigns/m');
    const stats = screen.getByRole('region', { name: 'Quick Stats – March 2030' });
    expect(within(stats).getByText('Email campaign').closest('li')?.textContent).toContain('1');
    expect(within(stats).getByRole('img', { name: 'Posts and campaigns per day in March 2030: 1 post, 1 campaign' })).toBeTruthy();
  });

  it('is narrowed to email, and to one product, which the server is asked for', async () => {
    const { asked } = await openWithCampaigns([mailing('m', 5), mailing('n', 5, 'draft', 'w2')], { posts: [scheduled('a', 5)] });
    await waitFor(() => expect(within(panel()).getByRole('heading', { name: 'Mailing m' })).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Platform'), { target: { value: 'email' } });
    await waitFor(() => expect(within(panel()).queryByRole('heading', { name: 'Launch a' })).toBeNull());
    expect(within(panel()).getByText('2 campaigns')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'w2' } });
    await waitFor(() => expect(within(panel()).queryByRole('heading', { name: 'Mailing m' })).toBeNull());
    expect(within(panel()).getByRole('heading', { name: 'Mailing n' })).toBeTruthy();
    expect(asked.some((line) => line.includes('workspaceId=w2'))).toBe(true);
  });

  it.each([
    ['scheduled', 'scheduled-time'],
    ['draft', 'planned-date'],
  ])('moves a %s campaign dropped on another day, keeping its time', async (status, call) => {
    const { sent, fake } = await openWithCampaigns([mailing('m', 5, status)]);
    await waitFor(() => expect(chip('Mailing m').getAttribute('draggable')).toBe('true'));

    fireEvent.dragStart(chip('Mailing m'));
    fireEvent.drop(cell('2030-03-09'));

    await waitFor(() => expect(sent).toEqual([{ route: `PUT /v1/campaigns/m/${call}`, body: { scheduledAt: at(9, 21, 15) } }]));
    await waitFor(() => expect(within(cell('2030-03-09')).getByRole('button', { name: /Mailing m/ })).toBeTruthy());
    // Nothing of it went to the post endpoints.
    expect(writes(fake.requests)).toEqual([]);
  });

  it('moves from the Move button, saying when it will be sent', async () => {
    const { sent } = await openWithCampaigns([mailing('m', 5)]);
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Move “Mailing m”' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Move “Mailing m”' }));
    const dialog = screen.getByRole('dialog', { name: 'Reschedule campaign' });
    expect(within(dialog).getByText(/will be sent at the time you choose/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Date and time'), { target: { value: '2030-03-12T16:45' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schedule' }));

    await waitFor(() => expect(sent[0]).toEqual({ route: 'PUT /v1/campaigns/m/scheduled-time', body: { scheduledAt: at(12, 16, 45) } }));
    await waitFor(() => expect(location()).toBe('/calendar?date=2030-03-12'));
  });

  it('takes a scheduled one back to a draft, copies it to the same day, and deletes a draft after asking', async () => {
    const { sent } = await openWithCampaigns([mailing('m', 5)]);
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Unschedule “Mailing m”' })).toBeTruthy());
    expect(within(panel()).queryByRole('button', { name: /^Delete/ })).toBeNull();

    fireEvent.click(within(panel()).getByRole('button', { name: 'Unschedule “Mailing m”' }));
    await waitFor(() => expect(within(panel()).getByRole('button', { name: 'Delete “Mailing m”' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Duplicate “Mailing m”' }));
    await waitFor(() => expect(within(panel()).getByRole('heading', { name: 'Copy' })).toBeTruthy());

    fireEvent.click(within(panel()).getByRole('button', { name: 'Delete “Copy”' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this campaign?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(within(panel()).queryByRole('heading', { name: 'Copy' })).toBeNull());

    expect(sent.map((entry) => entry.route)).toEqual([
      'POST /v1/campaigns/m/unschedule',
      'POST /v1/campaigns/copy/duplicate'.replace('copy', 'm'),
      'PUT /v1/campaigns/copy/planned-date',
      'DELETE /v1/campaigns/copy',
    ]);
  });

  it('opens the campaign editor for the chosen day, and fills in that day and time', async () => {
    await openWithCampaigns([], { emailEnabled: true });

    fireEvent.click(screen.getByRole('button', { name: 'Create Action' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Email Campaign' }));

    await waitFor(() => expect(location()).toBe('/campaigns/new?date=2030-03-05&time=09%3A00'));
  });

  it('cannot move or create while Email is not enabled', async () => {
    await openWithCampaigns([mailing('m', 5)], { emailEnabled: false });
    await waitFor(() => expect(within(panel()).getByRole('heading', { name: 'Mailing m' })).toBeTruthy());

    expect(chip('Mailing m').getAttribute('draggable')).toBe('false');
    expect(within(panel()).queryByRole('button', { name: /^(Move|Duplicate)/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create Action' }));
    expect((screen.getByRole('menuitem', { name: 'Email Campaign' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the posts on screen when the campaigns cannot be read', async () => {
    await openWithCampaigns([], { posts: [scheduled('a', 5)], failing: true });

    expect(await screen.findByText('The campaigns could not be loaded.')).toBeTruthy();
    await waitFor(() => expect(within(panel()).getByRole('heading', { name: 'Launch a' })).toBeTruthy());
  });

  it.each([
    ['a person without campaigns.view', { permissions }],
    ['an individual creator, whatever they hold', { member: { businessModel: 'creator' as const } }],
  ])('asks for no campaigns for %s', async (_who, options) => {
    const { asked } = await openWithCampaigns([mailing('m', 5)], options);

    expect(asked).toEqual([]);
    expect(screen.queryByText('Mailing m')).toBeNull();
    expect(within(screen.getByLabelText('Platform')).queryByRole('option', { name: 'Email' })).toBeNull();
  });
});

describe('the right button', () => {
  const rightClick = (element: Element) => fireEvent.contextMenu(element);
  const menu = () => screen.getByRole('menu');
  const choices = () => within(menu()).getAllByRole('menuitem').map((item) => item.textContent);

  it('on a day selects it and offers what can be created there', async () => {
    await open();

    rightClick(cell('2030-03-11'));

    expect(screen.getByRole('menu', { name: 'Create Action' })).toBeTruthy();
    expect(choices()).toEqual(['Post']);
    await waitFor(() => expect(location()).toBe('/calendar?date=2030-03-11'));
    expect(document.activeElement?.textContent).toBe('Post');

    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Post' }));
    const dialog = screen.getByRole('dialog', { name: 'Create New Action' });
    expect((within(dialog).getByLabelText('Date') as HTMLInputElement).value).toBe('2030-03-11');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes with Escape or a press outside, without choosing', async () => {
    await open();

    rightClick(cell('2030-03-11'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    rightClick(cell('2030-03-11'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('keeps the hour in the day view', async () => {
    await open({}, '/calendar?view=day&date=2030-03-05');

    rightClick(document.querySelector('[data-hour="16"]')!);
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Post' }));

    const dialog = screen.getByRole('dialog', { name: 'Create New Action' });
    expect((within(dialog).getByLabelText('Time') as HTMLInputElement).value).toBe('16:00');
  });

  it('offers nothing to create on a day that is over', async () => {
    await open({}, '/calendar?date=2020-01-06');

    rightClick(cell('2020-01-08'));

    expect((within(menu()).getByRole('menuitem', { name: 'Post' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(menu()).getByText('This day is over.')).toBeTruthy();
  });

  it('on an entry offers its details, a copy and cancelling, not the day menu', async () => {
    const { fake } = await open({ posts: [scheduled('a', 5)] });
    await waitFor(() => expect(chip('Launch a')).toBeTruthy());

    rightClick(chip('Launch a'));

    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(screen.getByRole('menu', { name: 'Actions for Launch a' })).toBeTruthy();
    expect(choices()).toEqual(['Details', 'Duplicate', 'Cancel schedule']);

    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Cancel schedule' }));
    await waitFor(() => expect(fake.posts[0]?.status).toBe('draft'));
  });

  it('deletes a draft after asking', async () => {
    const { fake } = await open({ posts: [draft('b', 5)] });
    await waitFor(() => expect(chip('Idea b')).toBeTruthy());

    rightClick(chip('Idea b'));
    expect(choices()).toEqual(['Details', 'Duplicate', 'Delete']);
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Delete' }));
    expect(writes(fake.requests)).toEqual([]);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(fake.posts).toHaveLength(0));
  });

  it('opens the page of the entry from Details', async () => {
    await open({ posts: [scheduled('a', 5)] });
    await waitFor(() => expect(chip('Launch a')).toBeTruthy());

    rightClick(chip('Launch a'));
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Details' }));

    await waitFor(() => expect(location()).toBe('/content-studio/a'));
  });

  it('gives someone who may only look the details, and leaves days to the browser', async () => {
    await open({ permissions: [PERMISSIONS.dashboardView, PERMISSIONS.calendarView, PERMISSIONS.contentStudioView], posts: [draft('b', 5)] });
    await waitFor(() => expect(chip('Idea b')).toBeTruthy());

    expect(rightClick(cell('2030-03-11'))).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();

    expect(rightClick(chip('Idea b'))).toBe(false);
    expect(choices()).toEqual(['Details']);
  });
});
