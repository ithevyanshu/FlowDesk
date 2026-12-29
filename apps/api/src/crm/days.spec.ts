import { dayIn, daysBefore, hourIn, quarterOf } from './days.js';

describe('days', () => {
  it('finds the quarter a day is in', () => {
    expect(quarterOf('2027-01-01')).toEqual({ from: '2027-01-01', to: '2027-03-31' });
    expect(quarterOf('2028-06-30')).toEqual({ from: '2028-04-01', to: '2028-06-30' });
    expect(quarterOf('2026-12-31')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
  });

  it('counts back over the ends of months and years', () => {
    expect(daysBefore('2027-01-05', 14)).toBe('2026-12-22');
    expect(daysBefore('2028-03-01', 1)).toBe('2028-02-29');
  });

  it('puts an instant on the day it is in the reporting time zone', () => {
    // 01:30 the next day in Kolkata, the default.
    expect(dayIn(new Date('2026-12-29T20:00:00Z'))).toBe('2026-12-30');
    expect(hourIn(new Date('2026-12-29T20:00:00Z'))).toBe(1);
  });
});
