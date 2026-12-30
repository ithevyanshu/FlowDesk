import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../api'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import type { BillingSettings as Settings } from '../salesDocuments'

const TEXT = ['name', 'address', 'gstin', 'email', 'phone', 'bank', 'quoteTerms', 'invoiceTerms', 'prefix'] as const

/** Who quotes and invoices are from, and what they start with. */
export default function BillingSettings() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  const { busy, error, run } = useRun(() => setNotice('Saved. Drafts use it from now on.'))
  useEffect(() => {
    api<Settings>('/billing/settings')
      .then(setSettings)
      .catch(() => setFailed('Could not load the settings. Reload the page to try again.'))
  }, [])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice('')
    const form = new FormData(event.currentTarget)
    const body = { ...Object.fromEntries(TEXT.map((key) => [key, String(form.get(key) ?? '')])), validDays: Number(form.get('validDays')), dueDays: Number(form.get('dueDays')) }
    void run(async () => setSettings(await api<Settings>('/billing/settings', { method: 'PATCH', body })))
  }
  return (
    <section className="narrow">
      <RecordHeader back={{ to: '/crm/invoices', label: 'Invoices' }} title="Billing settings" meta="Who your quotes and invoices are from. Ones already sent or issued keep what they had." />
      <ErrorLine>{failed}</ErrorLine>
      {!settings && !failed && <Loading />}
      {settings && (
        <form className="form" onSubmit={submit}>
          <label>
            Legal name
            <input name="name" defaultValue={settings.name} maxLength={200} required />
          </label>
          <label>
            Address
            <textarea name="address" rows={3} defaultValue={settings.address} maxLength={1000} />
          </label>
          <label>
            GSTIN
            <input name="gstin" defaultValue={settings.gstin} maxLength={15} />
            <span className="hint">With one, invoices are tax invoices, and FlowDesk works out CGST and SGST or IGST from the customer’s state. Leave it empty if you aren’t registered for GST.</span>
          </label>
          <div className="form-row">
            <label>
              Email
              <input name="email" type="email" defaultValue={settings.email} />
              <span className="hint">Where customers’ replies go. Empty: to whoever sent it.</span>
            </label>
            <label>
              Phone
              <input name="phone" defaultValue={settings.phone} maxLength={60} />
            </label>
          </div>
          <label>
            How to pay you
            <textarea name="bank" rows={4} defaultValue={settings.bank} maxLength={1000} />
            <span className="hint">For example the bank, account number and IFSC. It’s on every invoice.</span>
          </label>
          <div className="form-row">
            <label>
              Quotes stay open, in days
              <input name="validDays" type="number" min={1} max={365} defaultValue={settings.validDays} required />
            </label>
            <label>
              Customers have to pay, in days
              <input name="dueDays" type="number" min={0} max={365} defaultValue={settings.dueDays} required />
            </label>
          </div>
          <label>
            Invoice numbers start with
            <input name="prefix" defaultValue={settings.prefix} maxLength={5} pattern="[A-Za-z0-9]{1,5}" required />
            <span className="hint">INV gives INV-2627-00001. The count starts again every April, and after a change here.</span>
          </label>
          <label>
            Terms on quotes
            <textarea name="quoteTerms" rows={3} defaultValue={settings.quoteTerms} maxLength={5000} />
          </label>
          <label>
            Terms on invoices
            <textarea name="invoiceTerms" rows={3} defaultValue={settings.invoiceTerms} maxLength={5000} />
          </label>
          <Notice error={error} notice={notice} />
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
