import { byLeaveYear, credits, leaveDays, leaveYear, round2 } from './leave-days.js';

const week = { workingHours: [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '18:00' })), holidays: new Map([['2026-04-14', 'New year']]) };
const total = (days: { days: number }[]) => days.reduce((n, d) => n + d.days, 0);

describe('leave days', () => {
  it('skips weekends and holidays, and counts halves', () => {
    // Friday 10 to Wednesday 15 April 2026, with a holiday on the Tuesday.
    expect(leaveDays({ fromDay: '2026-04-10', toDay: '2026-04-15' }, week).map((d) => d.day)).toEqual(['2026-04-10', '2026-04-13', '2026-04-15']);
    expect(total(leaveDays({ fromDay: '2026-04-10', toDay: '2026-04-15', halfStart: true, halfEnd: true }, week))).toBe(2);
    expect(total(leaveDays({ fromDay: '2026-04-10', toDay: '2026-04-10', halfStart: true }, week))).toBe(0.5);
    expect(leaveDays({ fromDay: '2026-04-11', toDay: '2026-04-12' }, week)).toEqual([]);
  });

  it('knows the leave year, and splits leave across its end', () => {
    expect(leaveYear('2026-03-31', 4)).toEqual({ from: '2025-04-01', to: '2026-03-31' });
    expect(leaveYear('2026-04-01', 4)).toEqual({ from: '2026-04-01', to: '2027-03-31' });
    expect(leaveYear('2026-12-31', 1)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(byLeaveYear(leaveDays({ fromDay: '2026-03-30', toDay: '2026-04-02' }, week), 4)).toEqual([
      { day: '2026-03-30', days: 2 },
      { day: '2026-04-01', days: 2 },
    ]);
  });
});

describe('leave credits', () => {
  const yearly = { accrual: 'yearly' as const, yearlyDays: 12, yearStart: 4, today: '2026-10-05' };
  it('gives a year at once, less for someone who joins part-way', () => {
    expect(credits({ ...yearly, since: '2020-01-01' })).toEqual([{ key: 'accrued:2026-04-01', day: '2026-04-01', days: 12 }]);
    expect(credits({ ...yearly, since: '2026-09-20' })).toEqual([{ key: 'accrued:2026-04-01', day: '2026-09-20', days: 7 }]);
    expect(credits({ ...yearly, since: '2026-11-01' })).toEqual([]);
    expect(credits({ ...yearly, accrual: 'none', since: '2020-01-01' })).toEqual([]);
  });

  it('gives a twelfth a month that adds up to the whole', () => {
    const months = credits({ accrual: 'monthly', yearlyDays: 10, yearStart: 4, since: '2020-01-01', today: '2027-03-01' });
    expect(months).toHaveLength(12);
    expect(round2(total(months))).toBe(10);
    expect(credits({ accrual: 'monthly', yearlyDays: 12, yearStart: 1, since: '2026-02-15', today: '2026-03-31' })).toEqual([
      { key: 'accrued:2026-02', day: '2026-02-15', days: 1 },
      { key: 'accrued:2026-03', day: '2026-03-01', days: 1 },
    ]);
  });
});
