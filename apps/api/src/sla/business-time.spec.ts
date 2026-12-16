import { addBusinessMinutes, businessMinutesBetween, type Calendar } from './business-time.js';

const ist: Calendar = {
  timeZone: 'Asia/Kolkata',
  workingHours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })),
  holidays: new Set(['2027-01-26']), // Republic Day, a Tuesday
};
/** An IST wall-clock time as an instant. */
const at = (local: string) => new Date(`${local}+05:30`);
const iso = (d: Date) => d.toISOString();

describe('business time', () => {
  it('runs 24x7 without a calendar', () => {
    expect(iso(addBusinessMinutes(at('2027-01-23T23:50:00'), 15, null))).toBe(iso(at('2027-01-24T00:05:00')));
    expect(businessMinutesBetween(at('2027-01-23T23:50:00'), at('2027-01-24T00:05:00'), null)).toBe(15);
  });

  it('counts only working hours within a day', () => {
    expect(iso(addBusinessMinutes(at('2027-01-20T10:00:00'), 240, ist))).toBe(iso(at('2027-01-20T14:00:00')));
  });

  it('starts at the next opening when raised out of hours', () => {
    // Raised Wednesday 20:00: the clock starts Thursday 09:00.
    expect(iso(addBusinessMinutes(at('2027-01-20T20:00:00'), 60, ist))).toBe(iso(at('2027-01-21T10:00:00')));
    // Raised 07:30: starts at 09:00 the same day.
    expect(iso(addBusinessMinutes(at('2027-01-20T07:30:00'), 30, ist))).toBe(iso(at('2027-01-20T09:30:00')));
  });

  it('carries over evenings and weekends', () => {
    // Friday 16:00 + 4h: 2h on Friday, 2h on Monday.
    expect(iso(addBusinessMinutes(at('2027-01-22T16:00:00'), 240, ist))).toBe(iso(at('2027-01-25T11:00:00')));
  });

  it('skips holidays', () => {
    // Monday 17:00 + 2h: 1h Monday, Tuesday is Republic Day, 1h Wednesday.
    expect(iso(addBusinessMinutes(at('2027-01-25T17:00:00'), 120, ist))).toBe(iso(at('2027-01-27T10:00:00')));
  });

  it('matches the P3 resolution target: 3 business days of 9 hours', () => {
    // Wednesday 11:00 + 27h: Wed 7h, Thu 9h, Fri 9h, Mon 2h -> Monday 11:00.
    expect(iso(addBusinessMinutes(at('2027-01-20T11:00:00'), 3 * 9 * 60, ist))).toBe(iso(at('2027-01-25T11:00:00')));
  });

  it('ends exactly at closing time rather than rolling to the next day', () => {
    expect(iso(addBusinessMinutes(at('2027-01-20T17:00:00'), 60, ist))).toBe(iso(at('2027-01-20T18:00:00')));
  });

  it('measures working minutes between two instants, either way round', () => {
    const friday = at('2027-01-22T16:00:00');
    const monday = at('2027-01-25T11:00:00');
    expect(businessMinutesBetween(friday, monday, ist)).toBe(240);
    expect(businessMinutesBetween(monday, friday, ist)).toBe(-240);
    // Over a weekend only, nothing counts.
    expect(businessMinutesBetween(at('2027-01-23T10:00:00'), at('2027-01-24T17:00:00'), ist)).toBe(0);
  });

  it('is the inverse of adding', () => {
    const from = at('2027-01-21T15:17:00');
    for (const minutes of [1, 59, 300, 541, 2000]) {
      expect(businessMinutesBetween(from, addBusinessMinutes(from, minutes, ist), ist)).toBe(minutes);
    }
  });

  it('handles daylight saving time zones', () => {
    // London springs forward on 28 March 2027: 09:00-17:00 local is still 8 hours.
    const london: Calendar = { timeZone: 'Europe/London', workingHours: [{ day: 1, start: '09:00', end: '17:00' }], holidays: new Set() };
    const start = new Date('2027-03-22T09:00:00Z'); // Monday before, GMT
    const next = addBusinessMinutes(start, 8 * 60 + 60, london); // full Monday, then 1h into the next Monday (BST)
    expect(iso(next)).toBe('2027-03-29T09:00:00.000Z'); // 10:00 BST
  });

  it('refuses a calendar with no working hours', () => {
    expect(() => addBusinessMinutes(new Date(), 10, { ...ist, workingHours: [] })).toThrow(/no working hours/);
  });
});
