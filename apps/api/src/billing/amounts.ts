import type { SalesLine } from '../database/schema.js';

/** Sums in whole paise (or cents), as big integers: nothing here is ever a floating-point number. */

/** "12.5" with 3 decimals is 12500n. The text has been checked already. */
export function units(text: string, decimals: number): bigint {
  const [whole, part = ''] = text.split('.');
  return BigInt(whole + part.padEnd(decimals, '0').slice(0, decimals));
}

/** 123450n is "1234.50". */
export function amountText(paise: bigint): string {
  const sign = paise < 0n ? '-' : '';
  const digits = String(paise < 0n ? -paise : paise).padStart(3, '0');
  return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** Halves go up, as on any invoice. */
const divide = (n: bigint, by: bigint) => (n * 2n + by) / (by * 2n);

/**
 * GST in India: the central and the state's halves inside one state, one integrated tax between
 * states. Without a GSTIN there's one plain tax.
 */
export type TaxKind = 'intra' | 'inter' | 'plain';
/** Union territories without a legislature charge UTGST where a state charges SGST. */
const WITHOUT_LEGISLATURE = new Set(['04', '26', '31', '35', '38']);

export const taxKindOf = (sellerGstin: string, state: string): TaxKind => (!sellerGstin ? 'plain' : sellerGstin.slice(0, 2) === state ? 'intra' : 'inter');

export interface PricedLine extends SalesLine {
  /** After the discount, before tax. */
  taxable: string;
  tax: string;
  amount: string;
}
export interface TaxPart {
  label: string;
  rate: string;
  amount: string;
}
export interface Priced {
  lines: PricedLine[];
  taxes: TaxPart[];
  subtotal: string;
  tax: string;
  total: string;
}

const rateText = (hundredths: bigint) => amountText(hundredths).replace(/\.?0+$/, '');

export function price(lines: SalesLine[], kind: TaxKind, state = ''): Priced {
  const rates = new Map<bigint, bigint>();
  let subtotal = 0n;
  let tax = 0n;
  const priced = lines.map((line) => {
    // Thousandths of a unit times paise, times what's left after the discount in hundredths of a percent.
    const taxable = divide(units(line.quantity, 3) * units(line.price, 2) * (10_000n - units(line.discount, 2)), 10_000_000n);
    const rate = units(line.taxRate, 2);
    // Each half is rounded by itself, so the two are always equal.
    const lineTax = kind === 'intra' ? divide(taxable * rate, 20_000n) * 2n : divide(taxable * rate, 10_000n);
    subtotal += taxable;
    tax += lineTax;
    if (rate) rates.set(rate, (rates.get(rate) ?? 0n) + lineTax);
    return { ...line, taxable: amountText(taxable), tax: amountText(lineTax), amount: amountText(taxable + lineTax) };
  });
  const taxes = [...rates]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([rate, amount]): TaxPart[] => {
      if (kind !== 'intra') return [{ label: kind === 'inter' ? 'IGST' : 'Tax', rate: rateText(rate), amount: amountText(amount) }];
      // Half of 0.25% needs a third decimal.
      const half = { rate: String(Number(rate) / 200), amount: amountText(amount / 2n) };
      return [
        { label: 'CGST', ...half },
        { label: WITHOUT_LEGISLATURE.has(state) ? 'UTGST' : 'SGST', ...half },
      ];
    });
  return { lines: priced, taxes, subtotal: amountText(subtotal), tax: amountText(tax), total: amountText(subtotal + tax) };
}

/** The financial year a day is in, April to March: 2027-01-05 is in "2627". */
export function financialYear(day: string) {
  const [year, month] = day.split('-').map(Number);
  const from = month >= 4 ? year : year - 1;
  return `${String(from).slice(-2)}${String(from + 1).slice(-2)}`;
}
