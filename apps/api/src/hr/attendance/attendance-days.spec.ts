import { attendanceDays, instantOf, shiftOf, summarise } from './attendance-days.js';

const calendar = { workingHours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })), holidays: new Map([['2026-12-25', 'Christmas']]) };
const at = (day: string, start: string, end: string | null) => ({ day, source: 'self', ...shiftOf(day, start, end) });
const month = (records: ReturnType<typeof at>[], more: object = {}) =>
  attendanceDays({ from: '2026-12-21', to: '2026-12-31', today: '2026-12-30', joinedOn: null, lastWorkingDay: null, since: '2026-01-01', calendar, records: new Map(records.map((r) => [r.day, r])), leave: new Map([['2026-12-24', { days: 1, type: 'Casual leave' }], ['2026-12-28', { days: 0.5, type: 'Sick leave' }]]), rules: { graceMinutes: 15, fullDayMinutes: 480 }, ...more });
const states = (days: ReturnType<typeof month>) => Object.fromEntries(days.map((d) => [d.day.slice(8), d.state]));

describe('attendance days', () => {
  it('reads times on the clock here, and a night shift into the next morning', () => {
    expect(instantOf('2026-12-21', '09:30').toISOString()).toBe('2026-12-21T04:00:00.000Z');
    expect(shiftOf('2026-12-21', '22:00', '06:00').checkOut?.toISOString()).toBe('2026-12-22T00:30:00.000Z');
  });

  it('says what each day was, and adds up the month', () => {
    const days = month([at('2026-12-21', '09:15', '18:00'), at('2026-12-22', '09:16', '16:00'), at('2026-12-26', '10:00', '11:00'), at('2026-12-28', '13:00', '18:00'), at('2026-12-29', '09:00', null), at('2026-12-30', '09:00', null)]);
    expect(states(days)).toEqual({ 21: 'present', 22: 'short', 23: 'absent', 24: 'leave', 25: 'holiday', 26: 'present', 27: 'off', 28: 'present', 29: 'missed_out', 30: 'open', 31: 'none' });
    expect(days.filter((d) => d.late).map((d) => d.day)).toEqual(['2026-12-22']);
    expect(days[1]).toMatchObject({ checkIn: '09:16', checkOut: '16:00' });
    expect(summarise(days)).toMatchObject({ present: 6, late: 1, short: 1, missedOut: 1, absent: 1, leave: 1.5 });
  });

  it('counts half a day of leave with nothing recorded as half an absence', () => {
    expect(summarise(month([]))).toMatchObject({ present: 0, absent: 4.5, leave: 1.5 });
  });

  it('never calls a day absent before they joined, after they left, or before attendance began', () => {
    expect(states(month([], { joinedOn: '2026-12-23', lastWorkingDay: '2026-12-28' }))).toMatchObject({ 21: 'none', 22: 'none', 23: 'absent', 29: 'none' });
    expect(states(month([], { since: '2026-12-29' }))).toMatchObject({ 23: 'none', 29: 'absent' });
  });
});
