import type { LeaveAccrual, WorkingHours } from '../../database/schema.js';

/** Which days someone works. */
export interface WorkCalendar {
  workingHours: WorkingHours[];
  /** YYYY-MM-DD to its name. */
  holidays: ReadonlyMap<string, string>;
}
export interface Span {
  fromDay: string;
  toDay: string;
  halfStart?: boolean;
  halfEnd?: boolean;
}

export const plusDays = (day: string, n: number) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + n);
  return at.toISOString().slice(0, 10);
};
/** Both ends included. */
export function* eachDay(from: string, to: string) {
  for (let day = from; day <= to; day = plusDays(day, 1)) yield day;
}
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
export const worksOn = (day: string, calendar: WorkCalendar) => !calendar.holidays.has(day) && calendar.workingHours.some((h) => h.day === weekday(day));

/** The working days a stretch of leave takes, half ones as 0.5. Weekends and holidays inside it are free. */
export function leaveDays({ fromDay, toDay, halfStart, halfEnd }: Span, calendar: WorkCalendar): { day: string; days: number }[] {
  const taken: { day: string; days: number }[] = [];
  for (const day of eachDay(fromDay, toDay)) {
    if (!worksOn(day, calendar)) continue;
    taken.push({ day, days: (halfStart && day === fromDay) || (halfEnd && day === toDay) ? 0.5 : 1 });
  }
  return taken;
}

/** The leave year a day is in. `start` is the month it begins, 1 to 12. */
export function leaveYear(day: string, start: number) {
  const [year, month] = day.split('-').map(Number);
  const first = month >= start ? year : year - 1;
  const key = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  return { from: key(first, start - 1, 1), to: key(first + 1, start - 1, 0) };
}

/** Days split by the leave year they fall in, so leave across a year's end is taken from both. */
export function byLeaveYear(days: { day: string; days: number }[], start: number) {
  const years = new Map<string, { day: string; days: number }>();
  for (const d of days) {
    const { from } = leaveYear(d.day, start);
    const year = years.get(from);
    if (year) year.days += d.days;
    else years.set(from, { ...d });
  }
  return [...years.values()];
}

export interface Accruing {
  accrual: LeaveAccrual;
  yearlyDays: number;
  /** The later of the day the type was added and the day they joined. */
  since: string;
  today: string;
  yearStart: number;
}

/**
 * What should have been credited so far this leave year. Yearly: all of it on the first day, less for
 * someone who joins part-way, by month and to the nearest half. Monthly: a twelfth on the first of each
 * month, rounded so that twelve of them make the whole. The month someone joins in counts.
 */
export function credits({ accrual, yearlyDays, since, today, yearStart }: Accruing): { key: string; day: string; days: number }[] {
  if (accrual === 'none' || yearlyDays <= 0 || since > today) return [];
  const { from, to } = leaveYear(today, yearStart);
  if (since > to) return [];
  const begins = since > from ? since : from;
  const monthsIn = (day: string) => (Number(day.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(day.slice(5, 7)) - Number(from.slice(5, 7));
  const first = monthsIn(begins);
  if (accrual === 'yearly') return [{ key: `accrued:${from}`, day: begins, days: Math.round(((yearlyDays * (12 - first)) / 12) * 2) / 2 }];
  const upTo = (months: number) => round2((yearlyDays * months) / 12);
  return Array.from({ length: monthsIn(today) - first + 1 }, (_, i) => {
    const m = first + i;
    const day = new Date(Date.UTC(Number(from.slice(0, 4)), yearStart - 1 + m, 1)).toISOString().slice(0, 10);
    return { key: `accrued:${day.slice(0, 7)}`, day: day < begins ? begins : day, days: round2(upTo(m + 1) - upTo(m)) };
  });
}
