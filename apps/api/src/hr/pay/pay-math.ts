// What a month's pay comes to. Every rate, limit and slab is entered by HR with the day it starts:
// none is written here, so a change in the law is a new entry and old months keep their own.
import type { PayRateData, PayRateKind } from '../../database/schema.js';

export type Rounding = 'nearest' | 'up' | 'none';
export const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export function round(n: number, how: Rounding) {
  if (how === 'nearest') return Math.round(money(n));
  // Money first, so 45.0000001 isn't 46.
  return how === 'up' ? Math.ceil(money(n)) : money(n);
}

export interface Component {
  id: string;
  name: string;
  kind: 'earning' | 'deduction';
  /** Less for a month not fully worked. */
  prorated: boolean;
  taxable: boolean;
  countsForPf: boolean;
  countsForEsi: boolean;
}
export interface SalaryTerms {
  /** Monthly, by component. */
  amounts: Record<string, number>;
  pf: boolean;
  esi: boolean;
  /** Which professional tax applies, by the name its rates have. Empty: none. */
  professionalTax: string;
  /** Which tax regime applies, by the name its rates have. Empty: none is taken. */
  taxRegime: string;
  /** Deductions from taxable income for the year that HR has accepted. */
  yearlyDeductions: number;
  /** From an earlier employer in the same tax year. */
  earlierIncome: number;
  earlierTax: number;
  /** HR's own monthly figure, used instead of the calculated one. */
  monthlyTax: number | null;
}
export interface Extra {
  name: string;
  kind: 'earning' | 'deduction';
  amount: number;
  taxable: boolean;
}
export type Rates = { [K in PayRateKind]: { name: string; data: Extract<PayRateData, { kind: K }> }[] };

export interface PayLine {
  name: string;
  amount: number;
}
export interface PayResult {
  daysInMonth: number;
  daysPaid: number;
  earnings: PayLine[];
  deductions: PayLine[];
  /** What the employer pays on top. */
  employer: PayLine[];
  gross: number;
  net: number;
  taxable: number;
  tax: number;
  pf: { wage: number; employee: number; employer: number; pension: number } | null;
  esi: { wage: number; employee: number; employer: number } | null;
  professionalTax: { name: string; amount: number } | null;
  /** What HR should look at before finishing the run. */
  warnings: string[];
}

export function professionalTax(gross: number, month: number, data: Extract<PayRateData, { kind: 'professional_tax' }>) {
  const slab = [...data.slabs].sort((a, b) => b.from - a.from).find((s) => gross >= s.from);
  if (!slab) return 0;
  return data.specialMonth === month && slab.specialAmount !== null ? slab.specialAmount : slab.amount;
}

/** Tax on a year's taxable income, by slabs, with a rebate for small incomes, then cess. */
export function yearlyTax(income: number, data: Extract<PayRateData, { kind: 'income_tax' }>) {
  const taxable = Math.max(0, income - data.standardDeduction);
  const slabs = [...data.slabs].sort((a, b) => a.from - b.from);
  let tax = 0;
  slabs.forEach((s, i) => {
    const top = slabs[i + 1]?.from ?? Infinity;
    if (taxable > s.from) tax += ((Math.min(taxable, top) - s.from) * s.percent) / 100;
  });
  if (data.rebateUpTo !== null) {
    if (taxable <= data.rebateUpTo) tax = 0;
    // Just over the limit, the tax isn't more than what's over it, where the rules say so.
    else if (data.marginalRelief) tax = Math.min(tax, taxable - data.rebateUpTo);
  }
  return tax * (1 + data.cessPercent / 100);
}

export interface PayInputs {
  /** 1 to 12. */
  month: number;
  daysInMonth: number;
  daysPaid: number;
  components: Component[];
  terms: SalaryTerms;
  extras: Extra[];
  rates: Rates;
  /** This tax year so far, from the runs already finished here. */
  soFar: { taxable: number; tax: number };
  /** Months of the tax year left, this one included, or until their last. */
  monthsLeft: number;
}

export function calculate(input: PayInputs): PayResult {
  const { terms, components, rates } = input;
  const warnings: string[] = [];
  const share = input.daysInMonth ? Math.min(1, input.daysPaid / input.daysInMonth) : 0;
  const lines = components.map((c) => {
    const full = terms.amounts[c.id] ?? 0;
    return { ...c, full, amount: money(c.prorated ? full * share : full) };
  });
  const earned = lines.filter((l) => l.kind === 'earning' && l.amount > 0);
  const extraEarnings = input.extras.filter((e) => e.kind === 'earning');
  const sum = (of: { amount: number }[]) => money(of.reduce((s, l) => s + l.amount, 0));
  const earnings: PayLine[] = [...earned, ...extraEarnings].map(({ name, amount }) => ({ name, amount }));
  const gross = sum(earnings);
  const deductions: PayLine[] = [];
  const employer: PayLine[] = [];

  let pf: PayResult['pf'] = null;
  if (terms.pf) {
    const rate = rates.pf[0]?.data;
    if (!rate) warnings.push('PF is on for them, but no PF rate is entered for this month');
    else {
      const wages = sum(earned.filter((l) => l.countsForPf));
      const wage = rate.capped && rate.wageCeiling !== null ? Math.min(wages, rate.wageCeiling) : wages;
      const pensionWage = rate.wageCeiling !== null ? Math.min(wages, rate.wageCeiling) : wages;
      const total = round((wage * rate.employerPercent) / 100, rate.rounding);
      const pension = Math.min(total, round((pensionWage * rate.pensionPercent) / 100, rate.rounding));
      pf = { wage: money(wage), employee: round((wage * rate.employeePercent) / 100, rate.rounding), employer: total, pension };
      if (pf.employee) deductions.push({ name: 'Provident fund', amount: pf.employee });
      if (pf.employer) employer.push({ name: 'Provident fund', amount: pf.employer });
    }
  }

  let esi: PayResult['esi'] = null;
  if (terms.esi) {
    const rate = rates.esi[0]?.data;
    if (!rate) warnings.push('ESI is on for them, but no ESI rate is entered for this month');
    else {
      const wage = sum(earned.filter((l) => l.countsForEsi));
      // On the full month's wage: a short month doesn't bring anyone under the limit.
      const usual = money(lines.filter((l) => l.kind === 'earning' && l.countsForEsi).reduce((s, l) => s + l.full, 0));
      if (rate.wageLimit !== null && usual > rate.wageLimit) warnings.push('Their wages are over the ESI limit entered: check whether they’re still covered');
      esi = { wage, employee: round((wage * rate.employeePercent) / 100, rate.rounding), employer: round((wage * rate.employerPercent) / 100, rate.rounding) };
      if (esi.employee) deductions.push({ name: 'ESI', amount: esi.employee });
      if (esi.employer) employer.push({ name: 'ESI', amount: esi.employer });
    }
  }

  let pt: PayResult['professionalTax'] = null;
  if (terms.professionalTax) {
    const rate = rates.professional_tax.find((r) => r.name === terms.professionalTax);
    if (!rate) warnings.push(`No professional tax called ${terms.professionalTax} is entered for this month`);
    else {
      pt = { name: rate.name, amount: gross > 0 ? professionalTax(gross, input.month, rate.data) : 0 };
      if (pt.amount) deductions.push({ name: 'Professional tax', amount: pt.amount });
    }
  }

  const regular = sum(earned.filter((l) => l.taxable));
  const taxable = money(regular + sum(extraEarnings.filter((e) => e.taxable)));
  let tax = 0;
  if (terms.monthlyTax !== null) tax = terms.monthlyTax;
  else if (terms.taxRegime) {
    const rate = rates.income_tax.find((r) => r.name === terms.taxRegime);
    if (!rate) warnings.push(`No income tax called ${terms.taxRegime} is entered for this month`);
    else {
      // What the year will come to if the coming months are full ones, shared over the months left.
      const usual = money(lines.filter((l) => l.kind === 'earning' && l.taxable).reduce((s, l) => s + l.full, 0));
      const year = terms.earlierIncome + input.soFar.taxable + taxable + usual * Math.max(0, input.monthsLeft - 1) - terms.yearlyDeductions;
      const due = yearlyTax(year, rate.data) - terms.earlierTax - input.soFar.tax;
      tax = Math.max(0, round(due / Math.max(1, input.monthsLeft), 'nearest'));
      if (rate.data.surchargeOver !== null && year > rate.data.surchargeOver) warnings.push('Their income is over the surcharge limit entered. Surcharge isn’t worked out here: enter a monthly tax figure');
    }
  } else if (taxable > 0) warnings.push('No tax regime is chosen, so no income tax is taken');
  if (tax) deductions.push({ name: 'Income tax', amount: tax });

  deductions.push(...lines.filter((l) => l.kind === 'deduction' && l.amount > 0).map(({ name, amount }) => ({ name, amount })), ...input.extras.filter((e) => e.kind === 'deduction').map(({ name, amount }) => ({ name, amount })));
  const net = money(gross - sum(deductions));
  if (net < 0) warnings.push('The deductions are more than the pay');
  return { daysInMonth: input.daysInMonth, daysPaid: input.daysPaid, earnings, deductions, employer, gross, net, taxable, tax, pf, esi, professionalTax: pt, warnings };
}

/** The tax year a month is in, April to March, and how many of its months are left with this one. */
export function taxYear(month: string) {
  const [y, m] = month.split('-').map(Number);
  const first = m >= 4 ? y : y - 1;
  return { from: `${first}-04`, to: `${first + 1}-03`, monthsLeft: (first + 1 - y) * 12 + 3 - m + 1 };
}
export const monthsBetween = (from: string, to: string) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
