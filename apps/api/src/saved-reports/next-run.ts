import { TIME_ZONE } from '../crm/days.js';
import type { ReportSchedule } from '../database/schema.js';

const clock = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** What the clock on the wall says at an instant, as if it were UTC. */
function wall(at: Date) {
  const p = Object.fromEntries(clock.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** The instant the clock on the wall says this. Asked twice, for days the clocks change. */
function instant(wanted: number) {
  let at = wanted;
  for (let i = 0; i < 2; i++) at += wanted - wall(new Date(at));
  return new Date(at);
}

/** When a schedule is next due after an instant, in the time zone reports use. */
export function nextRun({ every, weekday, day, hour }: Pick<ReportSchedule, 'every' | 'weekday' | 'day' | 'hour'>, after: Date): Date {
  const start = new Date(wall(after));
  for (let i = 0; i <= 62; i++) {
    const date = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i, hour));
    const on = date.getUTCDay() || 7;
    if (every === 'weekday' && on > 5) continue;
    if (every === 'week' && on !== weekday) continue;
    if (every === 'month' && date.getUTCDate() !== day) continue;
    const at = instant(date.getTime());
    if (at > after) return at;
  }
  throw new Error('A schedule that never comes');
}
