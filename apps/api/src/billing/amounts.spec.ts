import { describe, expect, it } from 'vitest';
import type { SalesLine } from '../database/schema.js';
import { amountText, financialYear, price, taxKindOf, units } from './amounts.js';
import { isGstin } from './gst.js';

const line = (over: Partial<SalesLine>): SalesLine => ({ description: 'Support', code: '', quantity: '1', unit: '', price: '0.00', discount: '0', taxRate: '0', ...over });

describe('amounts', () => {
  it('reads and writes exact amounts', () => {
    expect(units('12.5', 3)).toBe(12500n);
    expect(units('0.05', 2)).toBe(5n);
    expect(amountText(5n)).toBe('0.05');
    expect(amountText(123450n)).toBe('1234.50');
  });

  it('splits tax inside a state, and charges one tax between states', () => {
    const lines = [line({ quantity: '2', price: '1500.00', discount: '10', taxRate: '18' })];
    expect(price(lines, 'intra', '29')).toMatchObject({
      subtotal: '2700.00',
      tax: '486.00',
      total: '3186.00',
      taxes: [
        { label: 'CGST', rate: '9', amount: '243.00' },
        { label: 'SGST', rate: '9', amount: '243.00' },
      ],
    });
    expect(price(lines, 'inter').taxes).toEqual([{ label: 'IGST', rate: '18', amount: '486.00' }]);
    expect(price(lines, 'plain').taxes).toEqual([{ label: 'Tax', rate: '18', amount: '486.00' }]);
    expect(price(lines, 'intra', '04').taxes[1].label).toBe('UTGST');
  });

  it('keeps the two halves equal, and adds up to the total', () => {
    const { taxes, subtotal, tax, total } = price([line({ price: '0.99', taxRate: '5' }), line({ quantity: '0.333', price: '100.00', taxRate: '0.25' })], 'intra', '27');
    expect(taxes.map((t) => [t.label, t.rate, t.amount])).toEqual([
      ['CGST', '0.125', '0.04'],
      ['SGST', '0.125', '0.04'],
      ['CGST', '2.5', '0.02'],
      ['SGST', '2.5', '0.02'],
    ]);
    expect(units(subtotal, 2) + units(tax, 2)).toBe(units(total, 2));
    expect(taxes.reduce((sum, t) => sum + units(t.amount, 2), 0n)).toBe(units(tax, 2));
  });

  it('stays exact where floating point would not', () => {
    expect(price([line({ quantity: '3', price: '1.15' }), line({ price: '999999999999.99' })], 'plain').total).toBe('1000000000003.44');
  });

  it('knows the financial year', () => {
    expect(financialYear('2027-03-31')).toBe('2627');
    expect(financialYear('2027-04-01')).toBe('2728');
    expect(financialYear('2099-12-01')).toBe('9900');
  });

  it('checks a GSTIN to its last character', () => {
    expect(isGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isGstin('27AAPFU0939F1ZW')).toBe(false);
    expect(isGstin('99AAPFU0939F1ZV')).toBe(false);
    expect(taxKindOf('27AAPFU0939F1ZV', '27')).toBe('intra');
    expect(taxKindOf('27AAPFU0939F1ZV', '29')).toBe('inter');
    expect(taxKindOf('', '29')).toBe('plain');
  });
});
