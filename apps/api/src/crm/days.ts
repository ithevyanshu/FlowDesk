/** Where a day starts and ends, as in reports. */
export const TIME_ZONE = process.env.REPORT_TIME_ZONE ?? 'Asia/Kolkata';

const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const hour = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' });

/** The day an instant falls on, as YYYY-MM-DD. */
export const dayIn = (at: Date) => parts.format(at);
export const hourIn = (at: Date) => Number(hour.format(at));

export function daysBefore(day: string, days: number) {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() - days);
  return at.toISOString().slice(0, 10);
}

/** The calendar quarter a day is in, first and last day included. April to March years have the same ones. */
export function quarterOf(day: string) {
  const [year, month] = day.split('-').map(Number);
  const first = Math.floor((month - 1) / 3) * 3;
  const key = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  return { from: key(year, first, 1), to: key(year, first + 3, 0) };
}
