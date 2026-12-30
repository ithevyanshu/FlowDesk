import { describe, expect, it } from 'vitest';
import { nextRun } from './next-run.js';

// The default zone, Asia/Kolkata, is 5½ hours ahead of UTC.
const at = (s: string) => new Date(s);
const base = { weekday: 1, day: 1, hour: 9 };

describe('nextRun', () => {
  it('is later today, or tomorrow once the hour has passed', () => {
    expect(nextRun({ ...base, every: 'day' }, at('2026-12-30T02:00:00Z'))).toEqual(at('2026-12-30T03:30:00Z'));
    expect(nextRun({ ...base, every: 'day' }, at('2026-12-30T03:30:00Z'))).toEqual(at('2026-12-31T03:30:00Z'));
  });
  it('goes by the day here, not in UTC', () => {
    // 1 January, 00:30 in India.
    expect(nextRun({ ...base, every: 'day' }, at('2026-12-31T19:00:00Z'))).toEqual(at('2027-01-01T03:30:00Z'));
  });
  it('skips weekends, and keeps to its weekday or day of the month', () => {
    // 2 January 2027 is a Saturday.
    expect(nextRun({ ...base, every: 'weekday' }, at('2027-01-01T04:00:00Z'))).toEqual(at('2027-01-04T03:30:00Z'));
    expect(nextRun({ ...base, every: 'week', weekday: 7 }, at('2026-12-30T04:00:00Z'))).toEqual(at('2027-01-03T03:30:00Z'));
    expect(nextRun({ ...base, every: 'month', day: 28 }, at('2026-12-30T04:00:00Z'))).toEqual(at('2027-01-28T03:30:00Z'));
  });
});
