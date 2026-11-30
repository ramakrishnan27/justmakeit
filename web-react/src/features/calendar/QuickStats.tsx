import type { PlatformRule, SocialPlatform } from '@/api/content';
import { Icon } from '@/components/icons/Icon';
import { PlatformIcon } from '@/features/content/icons';
import { platformName } from '@/lib/content';
import { countLabel } from '@/lib/format';
import { byDay, entriesLabel, inMonthOf, isCampaign, platformCounts, type CalendarEntry } from './calendarItems';
import { addDays, addMonths, monthLabel, shortDayLabel } from './dates';

/** One column of the chart: 6 units of bar and 3 of gap, so 31 days fit any width the panel has. */
const COLUMN = 9;
const BAR = 6;
const HEIGHT = 56;

/**
 * The month at a glance: how many posts go to each platform, how many email campaigns there are, and how much sits on each day. It
 * counts everything of the month for the chosen product or client, whatever the platform, type and status chips say.
 */
export function QuickStats({
  date,
  items,
  rules,
  campaigns,
}: {
  date: string;
  items: readonly CalendarEntry[];
  rules: readonly PlatformRule[];
  /** Whether this person's calendar holds campaigns. */
  campaigns: boolean;
}) {
  const month = inMonthOf(items, date);
  const counts = platformCounts(month);
  // The platforms the organization may use, and any other the month's posts still name.
  const platforms: SocialPlatform[] = rules.filter((rule) => rule.enabled || counts.has(rule.platform)).map((rule) => rule.platform);
  const title = `Quick Stats – ${monthLabel(date)}`;

  return (
    <section className="card cal-stats" aria-labelledby="cal-stats-title">
      <h2 id="cal-stats-title">{title}</h2>
      <ul className="cal-tiles">
        {platforms.map((platform) => (
          <li key={platform} className="cal-tile">
            <span className="cal-event-mark" data-tone={platform}>
              <PlatformIcon platform={platform} decorative />
            </span>
            <strong>{counts.get(platform) ?? 0}</strong>
            <span className="muted">
              {platformName(platform)} {counts.get(platform) === 1 ? 'post' : 'posts'}
            </span>
          </li>
        ))}
        {campaigns ? (
          <li className="cal-tile">
            <span className="cal-event-mark" data-tone="email">
              <Icon name="mail" />
            </span>
            <strong>{month.filter(isCampaign).length}</strong>
            <span className="muted">Email {month.filter(isCampaign).length === 1 ? 'campaign' : 'campaigns'}</span>
          </li>
        ) : null}
      </ul>
      <PerDay date={date} items={month} campaigns={campaigns} />
    </section>
  );
}

/**
 * What sits on each day of the month: one series, so one colour and no legend. Each column has a tooltip, and the same numbers are
 * in a table for a screen reader.
 */
function PerDay({ date, items, campaigns }: { date: string; items: readonly CalendarEntry[]; campaigns: boolean }) {
  const first = `${date.slice(0, 7)}-01`;
  const days: string[] = [];
  for (let day = first; day < addMonths(first, 1); day = addDays(day, 1)) {
    days.push(day);
  }

  const grouped = byDay(items);
  const values = days.map((day) => grouped.get(day)?.length ?? 0);
  const top = Math.max(1, ...values);
  const total = entriesLabel(items);
  const heading = campaigns ? 'Posts and campaigns per day' : 'Posts per day';
  const what = (count: number) => (campaigns ? countLabel(count, 'item') : countLabel(count, 'post'));

  if (items.length === 0) {
    return <p className="muted cal-chart-empty">{campaigns ? 'Nothing this month yet.' : 'No posts this month yet.'}</p>;
  }

  return (
    <figure className="cal-chart">
      <figcaption className="muted">
        {heading} · {total}, at most {Math.max(...values)} on one day
      </figcaption>
      <svg viewBox={`0 0 ${days.length * COLUMN} ${HEIGHT}`} role="img" aria-label={`${heading} in ${monthLabel(date)}: ${total}`}>
        <line className="cal-baseline" x1="0" y1={HEIGHT - 0.5} x2={days.length * COLUMN} y2={HEIGHT - 0.5} />
        {days.map((day, index) => {
          const value = values[index] as number;
          const height = value === 0 ? 0 : Math.max(4, (value / top) * (HEIGHT - 4));
          const x = index * COLUMN + (COLUMN - BAR) / 2;
          return (
            <g key={day} className="cal-bar">
              <title>
                {shortDayLabel(day)}: {what(value)}
              </title>
              {/* The whole column answers the pointer, not only the bar. */}
              <rect className="cal-hit" x={index * COLUMN} y="0" width={COLUMN} height={HEIGHT} />
              {value > 0 ? (
                // Rounded at the top, square on the baseline.
                <path
                  d={`M${x} ${HEIGHT - 1}v${-(height - 2)}q0 -2 2 -2h${BAR - 4}q2 0 2 2v${height - 2}z`}
                />
              ) : null}
            </g>
          );
        })}
      </svg>
      <table className="visually-hidden">
        <caption>{campaigns ? 'Days with posts or campaigns' : 'Days with posts'}</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">{campaigns ? 'Items' : 'Posts'}</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day, index) =>
            values[index] ? (
              <tr key={day}>
                <th scope="row">{shortDayLabel(day)}</th>
                <td>{values[index]}</td>
              </tr>
            ) : null,
          )}
        </tbody>
      </table>
    </figure>
  );
}
