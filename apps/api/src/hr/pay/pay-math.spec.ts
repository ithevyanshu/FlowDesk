import { calculate, professionalTax, round, taxYear, yearlyTax, type Component, type PayInputs, type Rates, type SalaryTerms } from './pay-math.js';

// Every rate here is made up for the test. None of them is the law's.
const part = (id: string, more: Partial<Component> = {}): Component => ({ id, name: id, kind: 'earning', prorated: true, taxable: true, countsForPf: false, countsForEsi: true, ...more });
const components = [part('Basic', { countsForPf: true }), part('Travel', { taxable: false, prorated: false }), part('Canteen', { kind: 'deduction', prorated: false, taxable: false, countsForEsi: false })];
const terms: SalaryTerms = { amounts: { Basic: 30000, Travel: 2000, Canteen: 500 }, pf: false, esi: false, professionalTax: '', taxRegime: '', yearlyDeductions: 0, earlierIncome: 0, earlierTax: 0, monthlyTax: null };
const tax = { kind: 'income_tax' as const, standardDeduction: 10000, slabs: [{ from: 0, percent: 0 }, { from: 100000, percent: 10 }, { from: 200000, percent: 20 }], rebateUpTo: null as number | null, marginalRelief: false, cessPercent: 5, surchargeOver: null as number | null };
const rates: Rates = {
  pf: [{ name: '', data: { kind: 'pf', employeePercent: 10, employerPercent: 10, pensionPercent: 6, wageCeiling: 20000, capped: true, rounding: 'nearest' } }],
  esi: [{ name: '', data: { kind: 'esi', employeePercent: 1, employerPercent: 3, wageLimit: 40000, rounding: 'up' } }],
  professional_tax: [{ name: 'Testland', data: { kind: 'professional_tax', slabs: [{ from: 0, amount: 0, specialAmount: null }, { from: 15000, amount: 150, specialAmount: 250 }], specialMonth: 2 } }],
  income_tax: [{ name: 'Test regime', data: tax }],
};
const pay = (more: Partial<PayInputs> & { terms?: SalaryTerms } = {}) => calculate({ month: 11, daysInMonth: 30, daysPaid: 30, components, terms, extras: [], rates, soFar: { taxable: 0, tax: 0 }, monthsLeft: 5, ...more });

describe('pay', () => {
  it('pays a full month, and less of what depends on days for a short one', () => {
    expect(pay()).toMatchObject({ gross: 32000, net: 31500, taxable: 30000, warnings: ['No tax regime is chosen, so no income tax is taken'] });
    expect(pay({ daysPaid: 15 })).toMatchObject({ gross: 17000, net: 16500, earnings: [{ name: 'Basic', amount: 15000 }, { name: 'Travel', amount: 2000 }] });
    expect(pay({ daysPaid: 0, components: [components[0]] })).toMatchObject({ gross: 0, net: 0 });
  });

  it('takes PF on the wage up to its ceiling, or on all of it', () => {
    expect(pay({ terms: { ...terms, pf: true } }).pf).toEqual({ wage: 20000, employee: 2000, employer: 2000, pension: 1200 });
    const uncapped = { ...rates, pf: [{ name: '', data: { ...rates.pf[0].data, capped: false } }] };
    expect(pay({ terms: { ...terms, pf: true }, rates: uncapped }).pf).toEqual({ wage: 30000, employee: 3000, employer: 3000, pension: 1200 });
    expect(pay({ terms: { ...terms, pf: true } }).net).toBe(29500);
  });

  it('rounds ESI up when told to, and warns over the limit by the usual wage', () => {
    const r = pay({ terms: { ...terms, esi: true, amounts: { Basic: 30001 } } });
    expect(r.esi).toEqual({ wage: 30001, employee: 301, employer: 901 });
    const high = pay({ daysPaid: 3, terms: { ...terms, esi: true, amounts: { Basic: 41000 } } });
    expect(high.warnings.join()).toContain('over the ESI limit');
    expect(round(45.000000001, 'up')).toBe(45);
    expect(round(45.01, 'up')).toBe(46);
  });

  it('finds the professional tax slab, and the month that differs', () => {
    const data = rates.professional_tax[0].data;
    expect([professionalTax(14999, 11, data), professionalTax(15000, 11, data), professionalTax(15000, 2, data)]).toEqual([0, 150, 250]);
    expect(pay({ terms: { ...terms, professionalTax: 'Testland' } }).professionalTax).toEqual({ name: 'Testland', amount: 150 });
    expect(pay({ terms: { ...terms, professionalTax: 'Elsewhere' } }).warnings.join()).toContain('Elsewhere');
  });

  it('works out a year of tax by slabs, with the rebate, relief just over it, and cess', () => {
    expect(yearlyTax(110000, tax)).toBe(0);
    expect(yearlyTax(260000, tax)).toBeCloseTo((10000 + 10000) * 1.05);
    expect(yearlyTax(160000, { ...tax, rebateUpTo: 150000 })).toBe(0);
    expect(yearlyTax(161000, { ...tax, rebateUpTo: 150000 })).toBeCloseTo(5100 * 1.05);
    expect(yearlyTax(161000, { ...tax, rebateUpTo: 150000, marginalRelief: true })).toBeCloseTo(1000 * 1.05);
  });

  it('spreads the year’s tax over the months left, less what was taken already', () => {
    const withTax = { ...terms, taxRegime: 'Test regime' };
    // 7 months at 30,000 before, 5 to come: 360,000 a year, 350,000 after the deduction.
    const year = (10000 + 30000) * 1.05;
    expect(pay({ terms: withTax, soFar: { taxable: 210000, tax: 0 } }).tax).toBe(Math.round(year / 5));
    expect(pay({ terms: withTax, soFar: { taxable: 210000, tax: 24500 } }).tax).toBe(Math.round((year - 24500) / 5));
    expect(pay({ terms: withTax, soFar: { taxable: 210000, tax: 90000 } }).tax).toBe(0);
    expect(pay({ terms: { ...withTax, monthlyTax: 1234 } }).tax).toBe(1234);
    expect(pay({ terms: withTax, extras: [{ name: 'Bonus', kind: 'earning', amount: 50000, taxable: true }], monthsLeft: 1, soFar: { taxable: 330000, tax: year } }).tax).toBe(50000 * 0.2 * 1.05);
  });

  it('warns when a rate is missing, or deductions are more than the pay', () => {
    const none = { pf: [], esi: [], professional_tax: [], income_tax: [] };
    expect(pay({ rates: none, terms: { ...terms, pf: true, esi: true, taxRegime: 'X' } }).warnings).toHaveLength(3);
    expect(pay({ extras: [{ name: 'Advance', kind: 'deduction', amount: 40000, taxable: false }] })).toMatchObject({ net: -8500, warnings: expect.arrayContaining(['The deductions are more than the pay']) });
  });

  it('knows the tax year, April to March', () => {
    expect(taxYear('2026-04')).toEqual({ from: '2026-04', to: '2027-03', monthsLeft: 12 });
    expect(taxYear('2027-03')).toEqual({ from: '2026-04', to: '2027-03', monthsLeft: 1 });
    expect(taxYear('2026-12').monthsLeft).toBe(4);
  });
});
