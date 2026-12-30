import { Injectable } from '@nestjs/common';
import { html, type Mailable } from '@nestjs/mail';
import type { CustomerDetails, SalesDocumentKind, SellerDetails } from '../database/schema.js';
import type { Priced } from './amounts.js';

export interface SalesDocumentMailData {
  kind: SalesDocumentKind;
  number: string;
  title: string;
  seller: SellerDetails;
  customer: CustomerDetails;
  message: string;
  priced: Priced;
  currency: string;
  /** Written out, such as 30 January 2027. */
  due: string | null;
  balance: string;
  paid: boolean;
  terms: string;
}

/** To the customer, so it's in the seller's name rather than FlowDesk's. */
@Injectable()
export class SalesDocumentMail implements Mailable<SalesDocumentMailData> {
  render({ kind, number, title, seller, customer, message, priced, currency, due, balance, paid, terms }: SalesDocumentMailData) {
    const money = (amount: string) => `${currency} ${Number(amount).toLocaleString(currency === 'INR' ? 'en-IN' : 'en', { minimumFractionDigits: 2 })}`;
    const cell = 'padding: 6px 12px 6px 0; border-bottom: 1px solid #e6eaef; vertical-align: top;';
    const sum = (label: string, amount: string) => html`<tr><td colspan="2" style="${cell}">${label}</td><td style="${cell} text-align: right;">${money(amount)}</td></tr>`;
    return {
      subject: `${kind === 'quote' ? 'Quote' : 'Invoice'} ${number} from ${seller.name}`,
      html: html`
        <div style="font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1c2430; max-width: 600px; line-height: 1.5;">
          <p style="font-weight: 600; margin: 0 0 24px;">${seller.name}</p>
          <p>Hi ${customer.attention || customer.name},</p>
          <p style="white-space: pre-wrap;">${message || (kind === 'quote' ? 'Here is our quote.' : 'Here is our invoice.')}</p>
          <p style="font-weight: 600;">${kind === 'quote' ? 'Quote' : 'Invoice'} ${number}: ${title}</p>
          <table style="border-collapse: collapse; font-size: 14px; width: 100%;">
            <tr>
              <th style="${cell} text-align: left;">Description</th>
              <th style="${cell} text-align: left;">Quantity</th>
              <th style="${cell} text-align: right;">Amount</th>
            </tr>
            ${priced.lines.map((l) => html`<tr><td style="${cell} white-space: pre-wrap;">${l.description}</td><td style="${cell}">${l.quantity} ${l.unit}</td><td style="${cell} text-align: right;">${money(l.taxable)}</td></tr>`)}
            ${priced.taxes.map((t) => sum(`${t.label} ${t.rate}%`, t.amount))} ${sum('Total', priced.total)} ${kind === 'invoice' && balance !== priced.total ? sum('Still to pay', balance) : ''}
          </table>
          ${due && !paid ? html`<p>${kind === 'quote' ? 'It is open until' : 'Please pay by'} ${due}.</p>` : ''}
          ${kind === 'invoice' && !paid && seller.bank ? html`<p style="font-weight: 600; margin-bottom: 0;">How to pay</p><p style="white-space: pre-wrap; margin-top: 0;">${seller.bank}</p>` : ''}
          ${terms ? html`<p style="white-space: pre-wrap; color: #6f7986; font-size: 13px;">${terms}</p>` : ''}
          <p style="white-space: pre-wrap; color: #6f7986; font-size: 13px;">${[seller.name, seller.address, seller.gstin && `GSTIN ${seller.gstin}`, seller.phone, seller.email].filter(Boolean).join('\n')}</p>
        </div>
      `,
    };
  }
}
