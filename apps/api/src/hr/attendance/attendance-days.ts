import { TIME_ZONE } from '../../crm/days.js';
import { eachDay, plusDays, worksOn, type WorkCalendar } from '../leave/leave-days.js';

const local = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const wall = (at: Date) => {
  const p = Object.fromEntries(local.formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
};
/** The instant a clock here shows `time` (HH:MM) on `day`. */
export function instantOf(day: string, time: string) {
  const shown = Date.parse(`${day}T${time}:00Z`);
  const guess = shown - (wall(new Date(shown)) - shown);
  // Once more, for a day the clocks change.
  return new Date(guess - (wall(new Date(guess)) - shown));
}
/** What a clock here shows, wherever the reader is. */
export const clockOf = (at: Date | null | undefined) => (at ? new Date(wall(at)).toISOString().slice(11, 16) : null);
/** In and out as typed. An out that isn't after the in is the next morning's: a night shift. */
export function shiftOf(day: string, start: string, end: string | null) {
  const checkIn = instantOf(day, start);
  if (!end) return { checkIn, checkOut: null };
  const same = instantOf(day, end);
  return { checkIn, checkOut: same > checkIn ? same : instantOf(plusDays(day, 1), end) };
}

export type DayState = 'present' | 'short' | 'open' | 'missed_out' | 'absent' | 'leave' | 'half_leave' | 'holiday' | 'off' | 'none';
export interface DayRow {
  day: string;
  state: DayState;
  late: boolean;
  minutes: number;
  /** Parts of the day: 0, 0.5 or 1. Half a day of leave with nothing recorded for the rest is half an absence. */
  leave: number;
  absent: number;
  /** HH:MM on the clock here. */
  checkIn: string | null;
  checkOut: string | null;
  /** The holiday, or the kind of leave. */
  label: string;
  source: string | null;
}
export interface Rules {
  graceMinutes: number;
  fullDayMinutes: number;
}
interface Record {
  day: string;
  checkIn: Date;
  checkOut: Date | null;
  source: string;
}

/**
 * What each day was. Leave and holidays come first; a working day with nothing recorded is an absence
 * once it's over, never on the day itself, and never before someone joined or after they left.
 */
export function attendanceDays(input: {
  from: string;
  to: string;
  today: string;
  joinedOn: string | null;
  lastWorkingDay: string | null;
  /** The day attendance was switched on: nothing before it is an absence. */
  since: string;
  calendar: WorkCalendar;
  records: ReadonlyMap<string, Record>;
  /** Approved leave by day: 1 or 0.5, and its type. */
  leave: ReadonlyMap<string, { days: number; type: string }>;
  rules: Rules;
}): DayRow[] {
  const { calendar, rules, today } = input;
  return [...eachDay(input.from, input.to)].map((day) => {
    const r = input.records.get(day);
    const away = input.leave.get(day);
    const works = worksOn(day, calendar);
    const base = { day, late: false, minutes: 0, leave: works && away ? away.days : 0, absent: 0, checkIn: clockOf(r?.checkIn), checkOut: clockOf(r?.checkOut), label: calendar.holidays.get(day) ?? away?.type ?? '', source: r?.source ?? null };
    if (r) {
      const minutes = r.checkOut ? Math.max(0, Math.round((r.checkOut.getTime() - r.checkIn.getTime()) / 60_000)) : 0;
      const hours = calendar.workingHours.find((h) => h.day === new Date(`${day}T00:00:00Z`).getUTCDay());
      const expected = works && hours ? instantOf(day, hours.start).getTime() + rules.graceMinutes * 60_000 : null;
      // Someone on leave for half the day may start late and stay for half the time.
      const late = !away && expected !== null && r.checkIn.getTime() >= expected + 60_000;
      const needed = works ? rules.fullDayMinutes * (1 - (away?.days ?? 0)) : 0;
      const state = !r.checkOut ? (day >= today ? 'open' : 'missed_out') : minutes < needed ? 'short' : 'present';
      return { ...base, late, minutes, state };
    }
    const outside = day >= today || day < input.since || (input.joinedOn && day < input.joinedOn) || (input.lastWorkingDay && day > input.lastWorkingDay);
    const state: DayState = calendar.holidays.has(day) ? 'holiday' : !works ? 'off' : away ? (away.days < 1 ? 'half_leave' : 'leave') : outside ? 'none' : 'absent';
    return { ...base, state, absent: outside ? 0 : state === 'absent' ? 1 : state === 'half_leave' ? 0.5 : 0 };
  });
}

/** A month in numbers. A day with no check-out counts as worked, and is listed so it can be put right. */
export function summarise(days: DayRow[]) {
  const n = (...states: DayState[]) => days.filter((d) => states.includes(d.state)).length;
  return {
    present: n('present', 'short', 'open', 'missed_out'),
    late: days.filter((d) => d.late).length,
    short: n('short'),
    missedOut: n('missed_out'),
    absent: days.reduce((sum, d) => sum + d.absent, 0),
    leave: days.reduce((sum, d) => sum + d.leave, 0),
    minutes: days.reduce((sum, d) => sum + d.minutes, 0),
  };
}
export type Summary = ReturnType<typeof summarise>;
export const timeText = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
