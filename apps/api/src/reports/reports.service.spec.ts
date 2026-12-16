import { bucketFor, compliance } from './reports.service.js';

const day = 86_400_000;
const at = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * day);

describe('report helpers', () => {
  it('buckets by day up to two months, by week up to a year, then by month', () => {
    expect(bucketFor(at(0), at(1))).toBe('day');
    expect(bucketFor(at(0), at(62))).toBe('day');
    expect(bucketFor(at(0), at(63))).toBe('week');
    expect(bucketFor(at(0), at(366))).toBe('week');
    expect(bucketFor(at(0), at(400))).toBe('month');
  });

  it('gives compliance as a whole percentage, and none without an outcome', () => {
    expect(compliance(1, 2)).toBe(33);
    expect(compliance(2, 1)).toBe(67);
    expect(compliance(5, 0)).toBe(100);
    expect(compliance(0, 0)).toBeNull();
  });
});
