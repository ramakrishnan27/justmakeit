// The calendar's arithmetic with days. A day is written "2026-11-30" (a "day key") and always means that day on the viewer's own
// clock; instants from the server are turned into the key of the local day they fall on. Weeks start on Monday.

const pad = (value: number) => String(value).padStart(2, '0');

/** The local day an instant or a Date falls on, as "YYYY-MM-DD". */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local midnight at the start of a day key. Noon is never needed: the constructor takes year, month and day as they are. */
export function dayStart(key: string): Date {
  const [year, month, day] = key.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, day);
}

/** Whether a text is a day that exists ("2026-02-30" does not). */
export function isDayKey(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayKey(dayStart(value)) === value;
}

export function addDays(key: string, count: number): string {
  const date = dayStart(key);
  date.setDate(date.getDate() + count);
  return dayKey(date);
}

/** The same day of another month, or that month's last day when it is shorter (31 January plus one month is 28 February). */
export function addMonths(key: string, count: number): string {
  const date = dayStart(key);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + count);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, last));
  return dayKey(date);
}

/** Whether two day keys are in the same month of the same year. */
export function sameMonth(a: string, b: string): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/** The Monday on or before a day. */
export function weekStart(key: string): string {
  // getDay() is 0 for Sunday; Monday first means Sunday is the seventh day.
  return addDays(key, -((dayStart(key).getDay() + 6) % 7));
}

/** The seven days of the week a day is in, Monday first. */
export function weekDays(key: string): string[] {
  const first = weekStart(key);
  return Array.from({ length: 7 }, (_, index) => addDays(first, index));
}

/** The days a month view shows: whole weeks from the Monday on or before the 1st to the Sunday on or after the last day. */
export function monthGrid(key: string): string[] {
  const first = `${key.slice(0, 7)}-01`;
  const lastDay = addDays(addMonths(first, 1), -1);
  const days: string[] = [];
  for (let day = weekStart(first); day <= lastDay || days.length % 7 !== 0; day = addDays(day, 1)) {
    days.push(day);
  }
  return days;
}

/** The instants a list of consecutive days covers: from the start of the first (inclusive) to the end of the last (exclusive). */
export function rangeOf(days: readonly string[]): { from: string; to: string } {
  return { from: dayStart(days[0] as string).toISOString(), to: dayStart(addDays(days[days.length - 1] as string, 1)).toISOString() };
}

/**
 * The time something new on a day starts at, as "HH:MM": the hour asked for while it is still to come, otherwise 09:00, or the next
 * full hour when that has passed today.
 */
export function startTime(day: string, now: Date, hour?: number): string {
  const today = dayKey(now);
  if (hour !== undefined && (day > today || hour > now.getHours())) {
    return `${pad(hour)}:00`;
  }
  if (day !== today || now.getHours() < 9) {
    return '09:00';
  }
  return `${pad(Math.min(23, now.getHours() + 1))}:${now.getHours() >= 23 ? '59' : '00'}`;
}

/** The instant of a day at a time of day, on the viewer's clock, as ISO text. */
export function atTime(key: string, hours: number, minutes: number): string {
  const date = dayStart(key);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en', options);
const monthTitle = format({ month: 'long', year: 'numeric' });
const longDay = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const panelDay = format({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = format({ weekday: 'short', day: 'numeric', month: 'short' });
const clock = format({ hour: '2-digit', minute: '2-digit' });

/** "November 2026". */
export const monthLabel = (key: string) => monthTitle.format(dayStart(key));
/** "Monday, November 30, 2026". */
export const longDayLabel = (key: string) => longDay.format(dayStart(key));
/** "Mon, Nov 30, 2026". */
export const panelDayLabel = (key: string) => panelDay.format(dayStart(key));
/** "Mon, Nov 30". */
export const shortDayLabel = (key: string) => shortDay.format(dayStart(key));
/** "09:00 AM", from an instant. */
export const timeLabel = (iso: string) => clock.format(new Date(iso));

/** "Nov 23 – 29, 2026", for the week a day is in. */
export function weekLabel(key: string): string {
  const days = weekDays(key);
  return format({ month: 'short', day: 'numeric', year: 'numeric' }).formatRange(dayStart(days[0] as string), dayStart(days[6] as string));
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
