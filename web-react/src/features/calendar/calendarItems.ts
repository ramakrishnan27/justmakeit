// The rules about what is on the calendar: posts and email campaigns, which ones the chips leave in, which day each sits on, what
// may be done to each, and the counts. Plain functions, so they are tested without a browser. The server decides again on every
// request.

import type { CampaignCalendarItem } from '@/api/campaigns';
import type { CalendarItem, ContentStatus, ContentType, SocialPlatform } from '@/api/content';
import { availableActions, type Abilities } from '@/features/content/rowActionRules';
import { statusLabel } from '@/lib/content';
import { countLabel } from '@/lib/format';
import type { CalendarFilters, StatusChip } from './calendarFilters';
import { atTime, dayKey, sameMonth } from './dates';

/** The kind of an entry that is an email campaign, beside the kinds of post. */
export const EMAIL_CAMPAIGN = 'email_campaign';

/** One thing on the calendar: a post as the server sends it, or an email campaign drawn the same way. */
export type CalendarEntry = Omit<CalendarItem, 'contentType'> & {
  contentType: ContentType | typeof EMAIL_CAMPAIGN;
  /** How many email addresses a campaign reaches. Posts have none. */
  recipients?: number;
};

export const isCampaign = (item: Pick<CalendarEntry, 'contentType'>) => item.contentType === EMAIL_CAMPAIGN;

// The words a campaign and a post use for the same stage are not all the same.
const campaignStatuses: Record<string, ContentStatus> = {
  draft: 'draft',
  scheduled: 'scheduled',
  sending: 'publishing',
  sent: 'published',
  failed: 'failed',
};

export function campaignEntry(campaign: CampaignCalendarItem): CalendarEntry {
  return {
    id: campaign.id,
    workspaceId: campaign.workspaceId,
    contentType: EMAIL_CAMPAIGN,
    title: campaign.name,
    excerpt: campaign.subject,
    status: campaignStatuses[campaign.status] ?? 'draft',
    at: campaign.at,
    platforms: [],
    recipients: campaign.recipients,
  };
}

/** Posts and campaigns as one list, earliest first. */
export function merged(posts: readonly CalendarItem[], campaigns: readonly CampaignCalendarItem[]): CalendarEntry[] {
  return [...posts, ...campaigns.map(campaignEntry)].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** The status as a person reads it: a campaign is sent, not published. */
export function entryStatusLabel(item: Pick<CalendarEntry, 'contentType' | 'status'>): string {
  if (isCampaign(item)) {
    if (item.status === 'published') {
      return 'Sent';
    }
    if (item.status === 'publishing') {
      return 'Sending';
    }
  }
  return statusLabel(item.status);
}

export const dayOf = (item: Pick<CalendarEntry, 'at'>) => dayKey(new Date(item.at));

export const statusChipOf = (status: ContentStatus): StatusChip | null =>
  status === 'publishing' ? 'scheduled' : status === 'archived' ? null : status;

/** What the platform, type and status choices leave in. A campaign's platform is email. The product or client is chosen on the server. */
export function matching(items: readonly CalendarEntry[], filters: Pick<CalendarFilters, 'platforms' | 'type' | 'statuses'>): CalendarEntry[] {
  return items.filter((item) => {
    const chip = statusChipOf(item.status);
    const platform =
      filters.platforms.length === 0 ||
      (isCampaign(item) ? filters.platforms.includes('email') : item.platforms.some((target) => filters.platforms.includes(target.platform)));
    return (
      platform &&
      (filters.type === '' || item.contentType === filters.type) &&
      (filters.statuses.length === 0 || (chip !== null && filters.statuses.includes(chip)))
    );
  });
}

/** What is on each day, each day's earliest first (the list is already in order). */
export function byDay(items: readonly CalendarEntry[]): Map<string, CalendarEntry[]> {
  const days = new Map<string, CalendarEntry[]>();
  for (const item of items) {
    const key = dayOf(item);
    const list = days.get(key);
    if (list) {
      list.push(item);
    } else {
      days.set(key, [item]);
    }
  }
  return days;
}

/** How many of the posts go to each social platform. A post going to two counts once for each; campaigns count in none. */
export function platformCounts(items: readonly CalendarEntry[]): Map<SocialPlatform, number> {
  const counts = new Map<SocialPlatform, number>();
  for (const item of items) {
    for (const target of item.platforms) {
      counts.set(target.platform, (counts.get(target.platform) ?? 0) + 1);
    }
  }
  return counts;
}

/** "2 posts, 1 campaign". */
export function entriesLabel(items: readonly Pick<CalendarEntry, 'contentType'>[]): string {
  const campaigns = items.filter(isCampaign).length;
  const posts = items.length - campaigns;
  const parts = [posts > 0 ? countLabel(posts, 'post') : null, campaigns > 0 ? countLabel(campaigns, 'campaign') : null];
  return parts.filter(Boolean).join(', ') || countLabel(0, 'post');
}

/** The entries of the month a day is in (the grid also holds days of the months around it). */
export const inMonthOf = (items: readonly CalendarEntry[], key: string) => items.filter((item) => sameMonth(dayOf(item), key));

/** What this person may do to campaigns. Writing, moving and scheduling also need Email enabled for the organization. */
export interface CampaignAbilities {
  canCreate: boolean;
  canSchedule: boolean;
  emailEnabled: boolean;
}

export interface CalendarAbilities {
  posts: Abilities;
  campaigns: CampaignAbilities;
}

/**
 * How a post can be moved to another time:
 * - `plan`: a draft's planned date changes (needs contentstudio.create);
 * - `schedule`: a scheduled or failed post is scheduled for the new time (needs contentstudio.publish);
 * - null: it has gone out or is going out, or the person may not.
 */
export function moveKind(status: ContentStatus, { canCreate, canPublish }: Abilities): 'plan' | 'schedule' | null {
  if (status === 'draft') {
    return canCreate ? 'plan' : null;
  }
  return canPublish && (status === 'scheduled' || status === 'failed') ? 'schedule' : null;
}

/**
 * The same for anything on the calendar. A campaign draft moves with campaigns.create and a scheduled one with
 * campaigns.schedule; a campaign that failed has no way to be scheduled again.
 */
export function moveKindOf(item: Pick<CalendarEntry, 'contentType' | 'status'>, abilities: CalendarAbilities): 'plan' | 'schedule' | null {
  if (!isCampaign(item)) {
    return moveKind(item.status, abilities.posts);
  }
  const { canCreate, canSchedule, emailEnabled } = abilities.campaigns;
  return item.status === 'failed' ? null : moveKind(item.status, { canCreate: canCreate && emailEnabled, canPublish: canSchedule && emailEnabled });
}

/** Dragging is for what is waiting to go out or being planned. A failed post is scheduled again only on purpose, from its button. */
export const canDrag = (item: CalendarEntry, abilities: CalendarAbilities) => item.status !== 'failed' && moveKindOf(item, abilities) !== null;

export type EntryAction = 'edit' | 'duplicate' | 'unschedule' | 'delete';

/** What can be done to an entry besides opening and moving it. The campaign rules are the ones of the campaign list. */
export function actionsOf(item: Pick<CalendarEntry, 'contentType' | 'status'>, abilities: CalendarAbilities): readonly string[] {
  if (!isCampaign(item)) {
    return availableActions(item.status, abilities.posts);
  }
  const { canCreate, canSchedule, emailEnabled } = abilities.campaigns;
  const draft = item.status === 'draft';
  // Back to draft also stops a campaign that is being sent, and resets one that failed.
  const waiting = item.status === 'scheduled' || item.status === 'publishing' || item.status === 'failed';
  const actions: Array<EntryAction | null> = [
    canCreate && draft && emailEnabled ? 'edit' : null,
    canCreate && emailEnabled ? 'duplicate' : null,
    canSchedule && waiting ? 'unschedule' : null,
    canCreate && draft ? 'delete' : null,
  ];
  return actions.filter((action): action is EntryAction => action !== null);
}

/** What taking an entry off the schedule is called; `plain` is the word for one that is only waiting. */
export function cancelLabel(item: Pick<CalendarEntry, 'contentType' | 'status'>, plain = 'Unschedule'): string {
  if (isCampaign(item) && item.status === 'publishing') {
    return 'Stop sending';
  }
  return isCampaign(item) && item.status === 'failed' ? 'Back to draft' : plain;
}

/** The instant an entry lands on when it is dropped on a day (it keeps its time) or on an hour of a day (it keeps its minutes). */
export function droppedAt(item: Pick<CalendarEntry, 'at'>, day: string, hour?: number): string {
  const was = new Date(item.at);
  return atTime(day, hour ?? was.getHours(), was.getMinutes());
}
