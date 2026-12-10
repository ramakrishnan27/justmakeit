import { describe, expect, it } from 'vitest';
import { CONTENT_STATUSES, type CalendarItem } from '@/api/content';
import { readRepositoryFile } from '@/test/repo';
import { filtersFromSearch, searchFromFilters, toggled } from './calendarFilters';
import {
  actionsOf,
  byDay,
  canDrag,
  cancelLabel,
  droppedAt,
  entriesLabel,
  entryStatusLabel,
  inMonthOf,
  matching,
  merged,
  moveKind,
  moveKindOf,
  platformCounts,
  statusChipOf,
  type CalendarAbilities,
} from './calendarItems';
import { addDays, addMonths, dayKey, isDayKey, monthGrid, rangeOf, startTime, weekDays, weekStart } from './dates';

const at = (day: number, hour = 9, minute = 0) => new Date(2030, 2, day, hour, minute).toISOString();

const item = (id: string, overrides: Partial<CalendarItem> = {}): CalendarItem => ({
  id,
  workspaceId: 'w1',
  contentType: 'social_post',
  title: id,
  excerpt: '',
  status: 'scheduled',
  at: at(5),
  platforms: [{ platform: 'instagram', publishStatus: 'scheduled' }],
  ...overrides,
});

const writer = { canCreate: true, canPublish: false };
const publisher = { canCreate: true, canPublish: true };
const reader = { canCreate: false, canPublish: false };

const everything = { canCreate: true, canSchedule: true, emailEnabled: true };
const may = (posts: typeof reader, campaigns: Partial<CalendarAbilities['campaigns']> = {}): CalendarAbilities => ({
  posts,
  campaigns: { ...everything, ...campaigns },
});

const mailing = (id: string, status = 'scheduled', day = 5) => ({
  id,
  workspaceId: 'w1',
  channel: 'email' as const,
  name: `Mailing ${id}`,
  subject: `About ${id}`,
  status,
  at: at(day, 12),
  recipients: 2,
});

describe('days', () => {
  it('knows a day that exists from one that does not', () => {
    expect(isDayKey('2028-02-29')).toBe(true);
    expect(isDayKey('2030-02-29')).toBe(false);
    expect(isDayKey('2030-13-01')).toBe(false);
    expect(isDayKey('5 March')).toBe(false);
    expect(isDayKey(null)).toBe(false);
  });

  it('adds days over the end of a month and a year', () => {
    expect(addDays('2030-12-31', 1)).toBe('2031-01-01');
    expect(addDays('2030-03-01', -1)).toBe('2030-02-28');
  });

  it('keeps the day of the month, or takes the last day of a shorter month', () => {
    expect(addMonths('2030-03-05', 1)).toBe('2030-04-05');
    expect(addMonths('2030-01-31', 1)).toBe('2030-02-28');
    expect(addMonths('2030-01-31', -13)).toBe('2028-12-31');
  });

  it('starts a week on Monday, also for a Sunday', () => {
    // 3 March 2030 is a Sunday.
    expect(weekStart('2030-03-03')).toBe('2030-02-25');
    expect(weekStart('2030-03-04')).toBe('2030-03-04');
    expect(weekDays('2030-03-06')).toEqual(['2030-03-04', '2030-03-05', '2030-03-06', '2030-03-07', '2030-03-08', '2030-03-09', '2030-03-10']);
  });

  it('shows whole weeks that hold every day of the month', () => {
    for (let month = 0; month < 36; month += 1) {
      const first = addMonths('2029-01-01', month);
      const grid = monthGrid(first);

      expect(grid.length % 7, first).toBe(0);
      expect(grid.length, first).toBeLessThanOrEqual(42);
      expect(weekStart(grid[0] as string), first).toBe(grid[0]);
      expect(grid, first).toContain(first);
      expect(grid, first).toContain(addDays(addMonths(first, 1), -1));
      expect(new Set(grid).size, first).toBe(grid.length);
      // Every week of the month is inside the grid, so one read serves the week view too.
      expect(grid, first).toEqual(expect.arrayContaining(weekDays(first)));
    }
  });

  it('starts something new at the hour asked for while it is to come, otherwise at nine or the next hour', () => {
    const noon = new Date(2030, 2, 5, 12, 30);

    expect(startTime('2030-03-06', noon)).toBe('09:00');
    expect(startTime('2030-03-06', noon, 7)).toBe('07:00');
    expect(startTime('2030-03-05', noon)).toBe('13:00');
    expect(startTime('2030-03-05', noon, 18)).toBe('18:00');
    expect(startTime('2030-03-05', noon, 12)).toBe('13:00');
    expect(startTime('2030-03-05', new Date(2030, 2, 5, 23, 10))).toBe('23:59');
  });

  it('covers the grid from the first midnight to the one after the last day', () => {
    const { from, to } = rangeOf(['2030-03-04', '2030-03-05']);

    expect(from).toBe(new Date(2030, 2, 4).toISOString());
    expect(to).toBe(new Date(2030, 2, 6).toISOString());
  });

  it('asks the server for no longer a span than it answers', () => {
    const server = readRepositoryFile('src/Platform.Content/DTOs/CalendarDtos.cs');
    const most = Number(/MaxDays = (\d+);/.exec(server)?.[1]);

    expect(most).toBeGreaterThanOrEqual(43);
  });
});

describe('the filters in the address', () => {
  const read = (search: string) => filtersFromSearch(new URLSearchParams(search), '2030-03-05');

  it('start at the month of today with nothing narrowed', () => {
    expect(read('')).toEqual({ view: 'month', date: '2030-03-05', workspaceId: '', platforms: [], type: '', statuses: [] });
    expect(searchFromFilters(read(''), '2030-03-05').toString()).toBe('');
  });

  it('keep what they know and ignore the rest', () => {
    expect(read('view=year&date=2030-02-30&platform=x,myspace,instagram&type=song&status=failed,archived')).toEqual({
      view: 'month',
      date: '2030-03-05',
      workspaceId: '',
      platforms: ['instagram', 'x'],
      type: '',
      statuses: ['failed'],
    });
  });

  it('survive a round trip', () => {
    const search = 'view=week&date=2030-04-01&workspace=w2&platform=instagram&type=blog_post&status=draft%2Cscheduled';

    expect(searchFromFilters(read(search), '2030-03-05').toString()).toBe(search);
  });

  it('turns a choice on and off', () => {
    expect(toggled(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('what is on the calendar', () => {
  const posts = [
    item('one'),
    item('two', { status: 'draft', platforms: [], contentType: 'blog_post' }),
    item('three', { status: 'publishing', at: at(6), platforms: [{ platform: 'x', publishStatus: 'publishing' }, { platform: 'instagram', publishStatus: 'published' }] }),
    item('april', { at: new Date(2030, 3, 1, 9).toISOString(), status: 'published' }),
  ];
  const all = { platforms: [], type: '', statuses: [] } as const;

  it('counts a post being published as scheduled, and has a chip for every status that can be on it', () => {
    expect(statusChipOf('publishing')).toBe('scheduled');
    for (const status of CONTENT_STATUSES.filter((value) => value !== 'archived')) {
      expect(statusChipOf(status), status).not.toBeNull();
    }
  });

  it('is narrowed by platform, kind and status together', () => {
    const ids = (filters: Parameters<typeof matching>[1]) => matching(posts, filters).map((p) => p.id);

    expect(ids(all)).toEqual(['one', 'two', 'three', 'april']);
    expect(ids({ ...all, platforms: ['x'] })).toEqual(['three']);
    expect(ids({ ...all, type: 'blog_post' })).toEqual(['two']);
    expect(ids({ ...all, statuses: ['scheduled'] })).toEqual(['one', 'three']);
    expect(ids({ ...all, statuses: ['draft', 'published'] })).toEqual(['two', 'april']);
  });

  it('sits on the day of the viewer, and counts once for each platform it goes to', () => {
    expect(byDay(posts).get('2030-03-05')?.map((p) => p.id)).toEqual(['one', 'two']);
    expect(inMonthOf(posts, '2030-03-20').map((p) => p.id)).toEqual(['one', 'two', 'three']);
    expect(platformCounts(inMonthOf(posts, '2030-03-01'))).toEqual(new Map([['instagram', 2], ['x', 1]]));
    expect(dayKey(new Date(at(5, 23, 59)))).toBe('2030-03-05');
  });
});

describe('moving a post', () => {
  it('changes the plan of a draft for a writer, and the schedule only for a publisher', () => {
    expect(moveKind('draft', writer)).toBe('plan');
    expect(moveKind('scheduled', writer)).toBeNull();
    expect(moveKind('failed', writer)).toBeNull();
    expect(moveKind('scheduled', publisher)).toBe('schedule');
    expect(moveKind('failed', publisher)).toBe('schedule');
    expect(moveKind('draft', reader)).toBeNull();
  });

  it('never moves what has gone out or is going out', () => {
    expect(moveKind('published', publisher)).toBeNull();
    expect(moveKind('publishing', publisher)).toBeNull();
    expect(moveKind('archived', publisher)).toBeNull();
  });

  it('does not let a failed post be dragged: scheduling it again is done on purpose', () => {
    expect(canDrag(item('a', { status: 'failed' }), may(publisher))).toBe(false);
    expect(canDrag(item('b'), may(publisher))).toBe(true);
    expect(canDrag(item('c'), may(writer))).toBe(false);
  });

  it('keeps the time on another day, and the minutes on another hour', () => {
    const post = item('a', { at: at(5, 14, 30) });

    expect(droppedAt(post, '2030-03-08')).toBe(at(8, 14, 30));
    expect(droppedAt(post, '2030-03-05', 9)).toBe(at(5, 9, 30));
    expect(droppedAt(post, '2030-03-05', 0)).toBe(at(5, 0, 30));
  });
});

describe('email campaigns on the calendar', () => {
  const entry = (status: string) => merged([], [mailing('m', status)])[0]!;

  it('sit among the posts in order of time, with the name as the title and the subject below', () => {
    const list = merged([item('late', { at: at(5, 15) }), item('early', { at: at(5, 8) })], [mailing('noon')]);
    list.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

    expect(merged([item('late', { at: at(5, 15) })], [mailing('noon')]).map((e) => e.id)).toEqual(['noon', 'late']);
    expect(list[1]).toMatchObject({ title: 'Mailing noon', excerpt: 'About noon', contentType: 'email_campaign', platforms: [], recipients: 2 });
    expect(entriesLabel(list)).toBe('2 posts, 1 campaign');
    expect(entriesLabel([])).toBe('0 posts');
  });

  it('say Sent where a post says Published', () => {
    expect(entryStatusLabel(entry('sent'))).toBe('Sent');
    expect(entryStatusLabel(entry('sending'))).toBe('Sending');
    expect(entryStatusLabel(entry('scheduled'))).toBe('Scheduled');
    expect(entryStatusLabel(item('p', { status: 'published' }))).toBe('Published');
  });

  it('are the email platform and a kind of their own', () => {
    const list = merged([item('p')], [mailing('m', 'draft')]);
    const ids = (filters: Parameters<typeof matching>[1]) => matching(list, filters).map((e) => e.id);
    const all = { platforms: [], type: '', statuses: [] } as const;

    expect(ids({ ...all, platforms: ['email'] })).toEqual(['m']);
    expect(ids({ ...all, platforms: ['instagram'] })).toEqual(['p']);
    expect(ids({ ...all, type: 'email_campaign' })).toEqual(['m']);
    expect(ids({ ...all, type: 'social_post' })).toEqual(['p']);
    expect(ids({ ...all, statuses: ['draft'] })).toEqual(['m']);
    expect(filtersFromSearch(new URLSearchParams('platform=email&type=email_campaign'), '2030-03-05')).toMatchObject({
      platforms: ['email'],
      type: 'email_campaign',
    });
    expect(platformCounts(list)).toEqual(new Map([['instagram', 1]]));
  });

  it('follow the campaign permissions, not the content ones', () => {
    expect(moveKindOf(entry('draft'), may(reader))).toBe('plan');
    expect(moveKindOf(entry('scheduled'), may(reader))).toBe('schedule');
    expect(moveKindOf(entry('scheduled'), may(publisher, { canSchedule: false }))).toBeNull();
    expect(moveKindOf(entry('draft'), may(publisher, { canCreate: false }))).toBeNull();
    expect(moveKindOf(entry('sent'), may(publisher))).toBeNull();
    expect(moveKindOf(entry('failed'), may(publisher))).toBeNull();
    expect(actionsOf(entry('draft'), may(reader))).toEqual(['edit', 'duplicate', 'delete']);
    expect(actionsOf(entry('scheduled'), may(reader))).toEqual(['duplicate', 'unschedule']);
    // Back to draft also stops a send and resets a failed one; what has been sent stays.
    expect(actionsOf(entry('sending'), may(reader))).toEqual(['duplicate', 'unschedule']);
    expect(actionsOf(entry('failed'), may(reader))).toEqual(['duplicate', 'unschedule']);
    expect(actionsOf(entry('sent'), may(reader))).toEqual(['duplicate']);
    expect(cancelLabel(entry('sending'))).toBe('Stop sending');
    expect(cancelLabel(entry('failed'), 'Cancel schedule')).toBe('Back to draft');
    expect(cancelLabel(entry('scheduled'), 'Cancel schedule')).toBe('Cancel schedule');
  });

  it('can only be read, taken back or deleted while Email is not enabled', () => {
    const off = may(reader, { emailEnabled: false });

    expect(moveKindOf(entry('draft'), off)).toBeNull();
    expect(moveKindOf(entry('scheduled'), off)).toBeNull();
    expect(actionsOf(entry('draft'), off)).toEqual(['delete']);
    expect(actionsOf(entry('scheduled'), off)).toEqual(['unschedule']);
  });

  it('are asked for no longer a span than the server answers', () => {
    const server = readRepositoryFile('src/Platform.Email/DTOs/CampaignDtos.cs');

    expect(Number(/MaxDays = (\d+);/.exec(server)?.[1])).toBeGreaterThanOrEqual(43);
  });
});
