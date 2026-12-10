// What the calendar is showing, held in the address (?view=&date=&workspace=&platform=&type=&status=), so a reload and the back
// button keep it. Anything the page does not know is ignored.

import { CONTENT_TYPES, SOCIAL_PLATFORMS, type ContentType, type SocialPlatform } from '@/api/content';
import { EMAIL_CAMPAIGN } from './calendarItems';
import { dayKey, isDayKey } from './dates';

export const VIEWS = [
  { value: 'month', label: 'Month' },
  { value: 'week', label: 'Week' },
  { value: 'day', label: 'Day' },
] as const;
export type CalendarView = (typeof VIEWS)[number]['value'];

/** What the platform choice offers: the social platforms of posts, and email, which is where campaigns go. */
export type CalendarPlatform = SocialPlatform | 'email';
const PLATFORM_CHOICES: readonly CalendarPlatform[] = [...SOCIAL_PLATFORMS, 'email'];

/** The statuses that can be chosen. A post being published counts as scheduled: it has not gone out yet. */
export const STATUS_CHIPS = [
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'published', label: 'Published' },
  { value: 'failed', label: 'Failed' },
] as const;
export type StatusChip = (typeof STATUS_CHIPS)[number]['value'];

export interface CalendarFilters {
  view: CalendarView;
  /** The selected day. The month and the week shown are the ones it is in. */
  date: string;
  /** A product or a client, or empty for all. */
  workspaceId: string;
  /** Empty means every platform. */
  platforms: readonly CalendarPlatform[];
  type: ContentType | typeof EMAIL_CAMPAIGN | '';
  /** Empty means every status. */
  statuses: readonly StatusChip[];
}

function listed<T extends string>(value: string | null, known: readonly T[]): T[] {
  const wanted = new Set((value ?? '').split(','));
  return known.filter((entry) => wanted.has(entry));
}

export function filtersFromSearch(params: URLSearchParams, today: string = dayKey(new Date())): CalendarFilters {
  const view = VIEWS.find((entry) => entry.value === params.get('view'))?.value ?? 'month';
  const date = params.get('date');
  const asked = params.get('type');
  const type = asked === EMAIL_CAMPAIGN ? EMAIL_CAMPAIGN : (CONTENT_TYPES.find((entry) => entry.value === asked)?.value ?? '');
  return {
    view,
    date: isDayKey(date) ? date : today,
    workspaceId: params.get('workspace') ?? '',
    platforms: listed(params.get('platform'), PLATFORM_CHOICES),
    type,
    statuses: listed(params.get('status'), STATUS_CHIPS.map((chip) => chip.value)),
  };
}

/** The address for these filters. Defaults (month view, today, nothing narrowed) are left out. */
export function searchFromFilters(filters: CalendarFilters, today: string = dayKey(new Date())): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string, standard = '') => {
    if (value !== standard) {
      params.set(key, value);
    }
  };
  set('view', filters.view, 'month');
  set('date', filters.date, today);
  set('workspace', filters.workspaceId);
  set('platform', filters.platforms.join(','));
  set('type', filters.type);
  set('status', filters.statuses.join(','));
  return params;
}

/** Whether anything narrows what is shown. */
export function isNarrowed(filters: CalendarFilters): boolean {
  return filters.workspaceId !== '' || filters.platforms.length > 0 || filters.type !== '' || filters.statuses.length > 0;
}

/** The list with the value taken out if it is there, otherwise with it added. */
export function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
}
