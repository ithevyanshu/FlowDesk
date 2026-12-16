import type { WorkingHours } from '../database/schema.js';

/** A business calendar: working hours in a time zone, minus holidays. */
export interface Calendar {
  timeZone: string;
  workingHours: WorkingHours[];
  /** Local dates, 'YYYY-MM-DD'. */
  holidays: ReadonlySet<string>;
}

const MINUTE = 60_000;
/** Far enough to cross any run of holidays; a calendar with no hours never ends. */
const MAX_DAYS = 3 * 366;

/**
 * The instant `minutes` working minutes after `from`. Without a calendar the
 * clock runs 24x7. Time between working windows, on weekends and on holidays
 * doesn't count.
 */
export function addBusinessMinutes(from: Date, minutes: number, calendar: Calendar | null): Date {
  if (!calendar) return new Date(from.getTime() + minutes * MINUTE);
  if (minutes < 0) throw new RangeError('minutes must not be negative');
  let left = minutes;
  for (const [start, end] of windows(from, calendar)) {
    const begin = Math.max(start, from.getTime());
    const available = (end - begin) / MINUTE;
    if (left <= available) return new Date(begin + left * MINUTE);
    left -= available;
  }
  throw new RangeError('The calendar has no working hours');
}

/** Working minutes from `from` to `to`; negative when `to` is earlier. */
export function businessMinutesBetween(from: Date, to: Date, calendar: Calendar | null): number {
  if (to < from) return -businessMinutesBetween(to, from, calendar);
  if (!calendar) return (to.getTime() - from.getTime()) / MINUTE;
  let total = 0;
  for (const [start, end] of windows(from, calendar)) {
    if (start >= to.getTime()) break;
    total += (Math.min(end, to.getTime()) - Math.max(start, from.getTime())) / MINUTE;
  }
  return total;
}

/** Working windows as [start, end] epoch ms, in order, from the local day containing `from`. */
function* windows(from: Date, calendar: Calendar): Generator<[number, number]> {
  let { year, month, day } = localParts(from, calendar.timeZone);
  for (let i = 0; i < MAX_DAYS; i++) {
    const date = new Date(Date.UTC(year, month - 1, day));
    const iso = date.toISOString().slice(0, 10);
    if (!calendar.holidays.has(iso)) {
      const hours = calendar.workingHours.filter((h) => h.day === date.getUTCDay()).sort((a, b) => a.start.localeCompare(b.start));
      for (const h of hours) {
        const start = zonedTime(year, month, day, h.start, calendar.timeZone);
        const end = zonedTime(year, month, day, h.end, calendar.timeZone);
        if (end > from.getTime() && end > start) yield [start, end];
      }
    }
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    [year, month, day] = [next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()];
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The wall-clock date and time of an instant in a time zone. */
export function localParts(at: Date, timeZone: string) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(at).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** Minutes the zone is ahead of UTC at an instant. */
function offsetMinutes(at: number, timeZone: string) {
  const p = localParts(new Date(at), timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(at / 1000) * 1000) / MINUTE);
}

/** The instant a local wall-clock time ('HH:mm') happens in a time zone. */
function zonedTime(year: number, month: number, day: number, hhmm: string, timeZone: string) {
  const [h, m] = hhmm.split(':').map(Number);
  const guess = Date.UTC(year, month - 1, day, h, m);
  // Twice, so an offset that changes between the guess and the answer (DST) settles.
  let at = guess - offsetMinutes(guess, timeZone) * MINUTE;
  at = guess - offsetMinutes(at, timeZone) * MINUTE;
  return at;
}
