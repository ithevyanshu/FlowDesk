import { Fragment } from 'react'
import { dayText } from './deals'
import { exactMoney, type BillingSettings, type SalesDocument } from './salesDocuments'

const stateText = (code: string, states: BillingSettings['states']) => (states[code] ? `${states[code]} (${code})` : '')

/** The quote or invoice itself, as the customer gets it on paper: black on white whatever the theme. */
export function SalesPaper({ doc, states }: { doc: SalesDocument; states: BillingSettings['states'] }) {
  const { seller, customer, currency } = doc
  const money = (value: string) => exactMoney(value, currency)
  const gst = doc.taxKind !== 'plain'
  const discounts = doc.lines.some((l) => Number(l.discount) > 0)
  const codes = doc.lines.some((l) => l.code)
  const invoice = doc.kind === 'invoice'
  return (
    <div className="paper" role="group" aria-label={invoice ? 'The invoice' : 'The quote'}>
      <header>
        <div>
          <strong>{seller.name}</strong>
          <p>{seller.address}</p>
          {gst && <p>GSTIN {seller.gstin}</p>}
          <p>{[seller.phone, seller.email].filter(Boolean).join(', ')}</p>
        </div>
        <div className="paper-head">
          <h2>{invoice ? (gst ? 'Tax invoice' : 'Invoice') : 'Quote'}</h2>
          <dl>
            <dt>Number</dt>
            <dd>{doc.number ?? 'Draft'}</dd>
            {doc.issuedOn && (
              <>
                <dt>Date</dt>
                <dd>{dayText(doc.issuedOn)}</dd>
              </>
            )}
            {doc.dueOn && (
              <>
                <dt>{invoice ? 'Due' : 'Open until'}</dt>
                <dd>{dayText(doc.dueOn)}</dd>
              </>
            )}
            {gst && (
              <>
                <dt>Place of supply</dt>
                <dd>{stateText(customer.state, states) || 'Not chosen'}</dd>
              </>
            )}
          </dl>
        </div>
      </header>
      {doc.status === 'cancelled' && <p className="paper-cancelled">Cancelled</p>}
      <section>
        <h3>To</h3>
        <strong>{customer.name}</strong>
        <p>{customer.address}</p>
        {customer.gstin && <p>GSTIN {customer.gstin}</p>}
        {customer.attention && <p>For the attention of {customer.attention}</p>}
      </section>
      <p className="paper-title">{doc.title}</p>
      <div className="paper-table">
        <table>
          <thead>
            <tr>
              <th>Description</th>
              {codes && <th>HSN/SAC</th>}
              <th className="amount">Quantity</th>
              <th className="amount">Price</th>
              {discounts && <th className="amount">Discount</th>}
              <th className="amount">Tax</th>
              <th className="amount">Before tax</th>
            </tr>
          </thead>
          <tbody>
            {doc.lines.map((l, i) => (
              <tr key={i}>
                <td>{l.description}</td>
                {codes && <td>{l.code}</td>}
                <td className="amount">
                  {l.quantity} {l.unit}
                </td>
                <td className="amount">{money(l.price)}</td>
                {discounts && <td className="amount">{Number(l.discount) > 0 && `${l.discount}%`}</td>}
                <td className="amount">{l.taxRate}%</td>
                <td className="amount">{money(l.taxable)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="paper-totals">
        {[['Before tax', doc.subtotal], ...doc.taxes.map((t) => [`${t.label} ${t.rate}%`, t.amount])].map(([label, value]) => (
          <Fragment key={label}>
            <dt>{label}</dt>
            <dd>{money(value)}</dd>
          </Fragment>
        ))}
        <dt className="paper-total">Total</dt>
        <dd className="paper-total">{money(doc.total)}</dd>
        {invoice && Number(doc.paid) > 0 && (
          <>
            <dt>Paid</dt>
            <dd>{money(doc.paid)}</dd>
            <dt>Still to pay</dt>
            <dd>{money(doc.balance)}</dd>
          </>
        )}
      </dl>
      {invoice && gst && <p>Tax payable on reverse charge: No</p>}
      {invoice && seller.bank && (
        <section>
          <h3>How to pay</h3>
          <p>{seller.bank}</p>
        </section>
      )}
      {doc.terms && (
        <section>
          <h3>Terms</h3>
          <p>{doc.terms}</p>
        </section>
      )}
      {invoice && gst && (
        <footer>
          <p>For {seller.name}</p>
          <p>Authorised signatory</p>
        </footer>
      )}
    </div>
  )
}
