import { Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { api, ApiError, formatDate, type Activity, type User } from '../api'
import { dayText } from '../deals'
import { useGo } from '../nav/addresses'
import { Link } from '../nav/Link'
import { recordVisit } from '../nav/navStore'
import { Notice, RecordHeader } from '../Record'
import { describeEdit, ErrorLine, History, Loading, useRun } from '../RecordParts'
import {
  DOCUMENT_STATUS_LABEL,
  documentPath,
  DocumentState,
  exactMoney,
  KINDS,
  PAYMENT_METHOD_LABEL,
  type BillingSettings,
  type DocumentCustomer,
  type DocumentKind,
  type DocumentLine,
  type DocumentStatus,
  type PaymentMethod,
  type SalesDocument,
} from '../salesDocuments'
import { SalesPaper } from '../SalesPaper'
import { useUnsaved, useWrite, type Unsaved } from '../unsaved'

type Panel = 'send' | 'pay' | 'cancel' | null

/** One quote or invoice: what the customer gets, and what can be done with it next. */
export default function SalesDocumentDetail({ me, kind }: { me: User; kind: DocumentKind }) {
  const { ref = '' } = useParams()
  const go = useGo()
  const [doc, setDoc] = useState<SalesDocument | null>(null)
  const [settings, setSettings] = useState<BillingSettings | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [failed, setFailed] = useState('')
  const [panel, setPanel] = useState<Panel>(null)
  const [notice, setNotice] = useState('')
  const [version, setVersion] = useState(0)
  const { busy, error, setError, run } = useRun(() => {}, 'That didn’t work. Try again.')
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const { path, one, title } = KINDS[kind]
  const unsaved = useUnsaved(doc?.id, doc?.updatedAt, reload)
  useEffect(() => {
    let current = true
    const at = `/billing/${path}/${encodeURIComponent(ref)}`
    Promise.all([api<SalesDocument>(at), api<Activity[]>(`${at}/activity`), api<BillingSettings>('/billing/settings')])
      .then(([d, log, s]) => {
        if (!current) return
        setFailed('')
        setDoc(d)
        setActivity(log)
        setSettings(s)
      })
      .catch((e) => current && setFailed(e instanceof ApiError && e.status === 404 ? `This ${one} doesn’t exist, or you can’t see it.` : `Could not load the ${one}. Reload the page to try again.`))
    return () => {
      current = false
    }
  }, [path, one, ref, version])
  useEffect(() => {
    if (doc) recordVisit({ path: documentPath(kind, doc), label: doc.title, meta: doc.number ?? `Draft ${one}` })
  }, [doc, kind, one])
  const done = useCallback((next: SalesDocument, said: string) => {
    setDoc(next)
    setPanel(null)
    setNotice(said)
    setVersion((v) => v + 1)
  }, [])

  if (failed)
    return (
      <section>
        <ErrorLine>{failed}</ErrorLine>
        <Link to={`/crm/${path}`}>Back to {title.toLowerCase()}</Link>
      </section>
    )
  if (!doc || !settings || ![doc.id, doc.number?.toLowerCase()].includes(ref.toLowerCase())) return <Loading />

  const at = `/billing/${path}/${doc.id}`
  // What's typed in the draft is saved first: what goes out is always what's on the screen.
  const act = (work: () => Promise<SalesDocument>, said: string) => {
    setNotice('')
    void run(async () => {
      await unsaved.saveFirst()
      done(await work(), said)
    })
  }
  const move = (status: DocumentStatus, said: string) => act(() => api<SalesDocument>(`${at}/status`, { body: { status } }), said)
  const open = (next: Panel) => {
    setNotice('')
    setError('')
    setPanel(panel === next ? null : next)
  }
  const openSend = () => {
    if (panel === 'send') return open('send')
    // Saved before the form opens, so the paper under it already shows what the customer will get.
    void run(async () => {
      await unsaved.saveFirst()
      open('send')
    })
  }
  const draft = doc.status === 'draft'
  const live = doc.status !== 'cancelled'

  return (
    <section className="detail sales-document">
      <RecordHeader
        back={{ to: `/crm/${path}`, label: title }}
        number={doc.number ?? undefined}
        title={doc.title}
        badges={
          <>
            <DocumentState kind={kind} status={doc.status} late={doc.late} />
            <span className="muted">{exactMoney(doc.total, doc.currency)}</span>
            {doc.status === 'issued' && doc.balance !== doc.total && <span className="muted">{exactMoney(doc.balance, doc.currency)} still to pay</span>}
          </>
        }
        actions={
          <>
            <button type="button" className="secondary" onClick={() => window.print()}>
              Print or save as PDF
            </button>
            {doc.canEdit && live && (kind === 'quote' || !draft) && (
              <button type="button" className={doc.emailedAt || doc.status === 'accepted' ? 'secondary' : ''} disabled={busy} onClick={openSend}>
                Email it
              </button>
            )}
            {doc.canEdit && kind === 'invoice' && draft && (
              <button type="button" disabled={busy} onClick={() => act(() => api<SalesDocument>(`${at}/issue`, { method: 'POST' }), 'Issued. It can’t be changed from here, only paid or cancelled.')}>
                Issue invoice
              </button>
            )}
            {doc.canInvoice && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    void go(documentPath('invoice', await api<SalesDocument>(`${at}/invoice`, { method: 'POST' })))
                  })
                }
              >
                Make an invoice
              </button>
            )}
          </>
        }
      />
      <Notice error={error} notice={notice} />
      {panel === 'send' && <SendForm doc={doc} at={at} saveFirst={unsaved.saveFirst} onSent={(d) => done(d, 'Sent.')} onBack={() => setPanel(null)} />}
      {panel === 'pay' && <PaymentForm doc={doc} at={at} onPaid={(d) => done(d, d.status === 'paid' ? 'Paid in full.' : 'Payment recorded.')} onBack={() => setPanel(null)} />}
      {panel === 'cancel' && <CancelForm at={at} one={one} onCancelled={(d) => done(d, 'Cancelled.')} onBack={() => setPanel(null)} />}
      <div className="detail-grid">
        <div>
          {draft && doc.canEdit && <Editor key={unsaved.key} doc={doc} at={at} settings={settings} unsaved={unsaved} onSaved={(d) => done(d, 'Saved.')} />}
          <SalesPaper doc={doc} states={settings.states} />
          <History activity={activity} describe={(a) => describe(a, doc)} />
        </div>
        <aside>
          {doc.canEdit && live && (
            <div className="document-moves">
              {doc.moves.includes('sent') && (
                <button type="button" className="secondary" disabled={busy} onClick={() => move('sent', 'Marked as sent.')}>
                  Mark as sent
                </button>
              )}
              {doc.moves.includes('accepted') && (
                <button type="button" disabled={busy} onClick={() => move('accepted', 'Accepted.')}>
                  Customer accepted
                </button>
              )}
              {doc.moves.includes('declined') && (
                <button type="button" className="secondary" disabled={busy} onClick={() => move('declined', 'Declined.')}>
                  Customer declined
                </button>
              )}
              {doc.moves.includes('draft') && (
                <button type="button" className="secondary" disabled={busy} onClick={() => move('draft', 'It’s a draft again.')}>
                  Change it
                </button>
              )}
              {doc.status === 'issued' && (
                <button type="button" onClick={() => open('pay')}>
                  Record a payment
                </button>
              )}
              {doc.status !== 'paid' && (
                <button type="button" className="secondary" onClick={() => open('cancel')}>
                  Cancel {one}
                </button>
              )}
            </div>
          )}
          <dl className="facts">
            {doc.company && (
              <div>
                <dt>Company</dt>
                <dd>
                  <Link to={`/crm/companies/${doc.company.number}`}>{doc.company.name}</Link>
                </dd>
              </div>
            )}
            {doc.contact && (
              <div>
                <dt>Contact</dt>
                <dd>
                  <Link to={`/crm/contacts/${doc.contact.id}`}>{doc.contact.name}</Link>
                </dd>
              </div>
            )}
            {doc.deal && (
              <div>
                <dt>Deal</dt>
                <dd>
                  <Link to={`/crm/deals/${doc.deal.number}`}>{doc.deal.title}</Link>
                </dd>
              </div>
            )}
            {doc.related.map((r) => (
              <div key={r.id}>
                <dt>{r.kind === 'quote' ? 'From quote' : 'Invoice'}</dt>
                <dd>
                  <Link to={documentPath(r.kind, r)}>{r.number ?? 'Not issued yet'}</Link> <span className="muted small">{DOCUMENT_STATUS_LABEL[r.status]}</span>
                </dd>
              </div>
            ))}
            <div>
              <dt>Owner</dt>
              <dd>{doc.owner?.name ?? 'Nobody'}</dd>
            </div>
            {doc.emailedAt && (
              <div>
                <dt>Last emailed</dt>
                <dd>{formatDate(doc.emailedAt)}</dd>
              </div>
            )}
            {doc.cancelReason && (
              <div>
                <dt>Cancelled because</dt>
                <dd>{doc.cancelReason}</dd>
              </div>
            )}
          </dl>
          {doc.payments.length > 0 && (
            <section aria-labelledby="payments-title">
              <h2 id="payments-title">Payments</h2>
              <ul className="rule-sent">
                {doc.payments.map((p) => (
                  <li key={p.id}>
                    {exactMoney(p.amount, doc.currency)}
                    <span className="muted small">
                      {PAYMENT_METHOD_LABEL[p.method]}, {dayText(p.paidOn)}
                      {p.reference && `, ${p.reference}`}
                    </span>
                    {doc.canEdit && (
                      <span>
                        <button type="button" className="link small" disabled={busy} onClick={() => act(() => api<SalesDocument>(`${at}/payments/${p.id}`, { method: 'DELETE' }), 'Payment removed.')}>
                          Remove
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {me.roles.includes('admin') && draft && !settings.address && (
            <p className="small">
              Add your address in <Link to="/crm/billing-settings">Billing settings</Link> before you issue invoices.
            </p>
          )}
        </aside>
      </div>
    </section>
  )
}

const FIELD: Record<keyof DocumentLine, string> = { description: 'description', code: 'HSN/SAC', quantity: 'quantity', unit: 'unit', price: 'price', discount: 'discount', taxRate: 'tax' }
const BLANK: DocumentLine = { description: '', code: '', quantity: '1', unit: '', price: '', discount: '0', taxRate: '18' }

/** A draft's content. What it adds up to shows on the paper below, once it's saved. */
function Editor({ doc, at, settings, unsaved, onSaved }: { doc: SalesDocument; at: string; settings: BillingSettings; unsaved: Unsaved; onSaved: (doc: SalesDocument) => void }) {
  const [customer, setCustomer] = useState<DocumentCustomer>(doc.customer)
  const [lines, setLines] = useState<(DocumentLine & { key: number })[]>(() =>
    (doc.lines.length ? doc.lines : [{ ...BLANK, taxRate: settings.gstin ? '18' : '0' }]).map(({ description, code, quantity, unit, price, discount, taxRate }, key) => ({ description, code, quantity, unit, price, discount, taxRate, key })),
  )
  const { busy, error, run } = useRun(() => {})
  const setLine = (key: number, change: Partial<DocumentLine>) => setLines(lines.map((l) => (l.key === key ? { ...l, ...change } : l)))
  const field = (key: keyof DocumentCustomer) => ({ value: customer[key], onChange: (e: { target: { value: string } }) => setCustomer({ ...customer, [key]: e.target.value }) })
  const editor = useRef<HTMLFormElement>(null)
  const touched = () => editor.current && unsaved.mark(editor.current)
  async function write(from: HTMLFormElement) {
    const form = new FormData(from)
    const body = { title: form.get('title'), dueOn: String(form.get('dueOn') ?? '') || null, terms: form.get('terms'), customer, lines: lines.map(({ key: _k, ...l }) => l) }
    try {
      return await api<SalesDocument>(at, { method: 'PATCH', body })
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      // The API names a field by its key: say which line and box it is instead.
      throw new ApiError(e.status, e.message.replace(/lines\.(\d+)\.(\w+): /g, (_, i, key) => `Line ${Number(i) + 1}, ${FIELD[key as keyof DocumentLine] ?? key}: `).replace(/customer\.\w+: /g, ''))
    }
  }
  useWrite(unsaved, write)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    void run(async () => {
      const saved = await write(form)
      unsaved.clear()
      onSaved(saved)
    })
  }
  return (
    <form ref={editor} className="form document-editor" onSubmit={submit} onChange={touched}>
      <div className="form-row">
        <label>
          Title
          <input name="title" defaultValue={doc.title} required minLength={2} maxLength={200} />
        </label>
        <label>
          {doc.kind === 'quote' ? 'Open until' : 'Due'}
          <input name="dueOn" type="date" defaultValue={doc.dueOn ?? ''} />
          {doc.kind === 'invoice' && <span className="hint">Empty: {settings.dueDays} days after you issue it.</span>}
        </label>
      </div>
      <fieldset>
        <legend>Customer</legend>
        <div className="form-row">
          <label>
            Made out to
            <input {...field('name')} required minLength={2} maxLength={200} />
          </label>
          <label>
            For the attention of
            <input {...field('attention')} maxLength={200} />
          </label>
        </div>
        <label>
          Address
          <textarea {...field('address')} rows={2} maxLength={1000} />
        </label>
        <div className="form-row">
          <label>
            GSTIN
            <input
              value={customer.gstin}
              maxLength={15}
              onChange={(e) => {
                const gstin = e.target.value.toUpperCase()
                const state = gstin.slice(0, 2)
                setCustomer({ ...customer, gstin, ...(gstin.length === 15 && state in settings.states && { state }) })
              }}
            />
            <span className="hint">Empty if they have none.</span>
          </label>
          <label>
            State{settings.gstin && ', where it’s supplied'}
            <select value={customer.state} onChange={(e) => setCustomer({ ...customer, state: e.target.value })}>
              <option value="">Not chosen</option>
              {Object.entries(settings.states)
                .sort(([, a], [, b]) => a.localeCompare(b))
                .map(([code, name]) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
            </select>
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend>Lines</legend>
        {lines.map((l, i) => (
          <div key={l.key} className="document-line" role="group" aria-label={`Line ${i + 1}`}>
            <label className="wide">
              Description
              <textarea rows={1} value={l.description} required maxLength={1000} onChange={(e) => setLine(l.key, { description: e.target.value })} />
            </label>
            <label>
              HSN/SAC
              <input value={l.code} inputMode="numeric" maxLength={8} onChange={(e) => setLine(l.key, { code: e.target.value })} />
            </label>
            <label>
              Quantity
              <input value={l.quantity} inputMode="decimal" required onChange={(e) => setLine(l.key, { quantity: e.target.value })} />
            </label>
            <label>
              Unit
              <input value={l.unit} maxLength={20} onChange={(e) => setLine(l.key, { unit: e.target.value })} />
            </label>
            <label>
              Price
              <input value={l.price} inputMode="decimal" required onChange={(e) => setLine(l.key, { price: e.target.value })} />
            </label>
            <label>
              Discount %
              <input value={l.discount} inputMode="decimal" onChange={(e) => setLine(l.key, { discount: e.target.value })} />
            </label>
            <label>
              Tax %
              <input value={l.taxRate} inputMode="decimal" onChange={(e) => setLine(l.key, { taxRate: e.target.value })} />
            </label>
            <button type="button" className="icon secondary" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => {
                setLines(lines.filter((x) => x !== l))
                touched()
              }}>
              <X size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        ))}
        <div>
          <button
            type="button"
            className="secondary small"
            disabled={lines.length >= 100}
            onClick={() => {
              setLines([...lines, { ...BLANK, taxRate: lines.at(-1)!.taxRate, key: Math.max(...lines.map((l) => l.key)) + 1 }])
              touched()
            }}
          >
            <Plus size={14} strokeWidth={1.75} aria-hidden="true" /> Add a line
          </button>
        </div>
      </fieldset>
      <label>
        Terms
        <textarea name="terms" rows={2} defaultValue={doc.terms} maxLength={5000} />
      </label>
      <Notice error={error} />
      <div className="actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save draft'}
        </button>
      </div>
    </form>
  )
}

function SendForm({ doc, at, saveFirst, onSent, onBack }: { doc: SalesDocument; at: string; saveFirst: () => Promise<void>; onSent: (doc: SalesDocument) => void; onBack: () => void }) {
  const { busy, error, run } = useRun(() => {})
  return (
    <form
      className="form document-panel"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          await saveFirst()
          onSent(await api<SalesDocument>(`${at}/send`, { body: { to: form.get('to'), message: form.get('message') } }))
        })
      }}
    >
      <label>
        Email it to
        <input name="to" type="email" required defaultValue={doc.customer.email} autoFocus />
      </label>
      <label>
        Message
        <textarea name="message" rows={3} maxLength={5000} defaultValue={doc.kind === 'quote' ? 'Here is our quote. Reply to this email with any questions.' : 'Here is our invoice. Reply to this email with any questions.'} />
        <span className="hint">The lines, tax and total go under it. For a PDF, print it and choose “Save as PDF”.</span>
      </label>
      <Notice error={error} />
      <Buttons busy={busy} label="Send email" onBack={onBack} />
    </form>
  )
}

function PaymentForm({ doc, at, onPaid, onBack }: { doc: SalesDocument; at: string; onPaid: (doc: SalesDocument) => void; onBack: () => void }) {
  const { busy, error, run } = useRun(() => {})
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  return (
    <form
      className="form document-panel"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const body = Object.fromEntries(new FormData(e.currentTarget))
        void run(async () => onPaid(await api<SalesDocument>(`${at}/payments`, { body })))
      }}
    >
      <div className="form-row">
        <label>
          Amount received
          <input name="amount" inputMode="decimal" required defaultValue={doc.balance} autoFocus />
        </label>
        <label>
          On
          <input name="paidOn" type="date" required max={today} defaultValue={today} />
        </label>
      </div>
      <div className="form-row">
        <label>
          How
          <select name="method">
            {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reference
          <input name="reference" maxLength={200} />
        </label>
      </div>
      <Notice error={error} />
      <Buttons busy={busy} label="Record payment" onBack={onBack} />
    </form>
  )
}

function CancelForm({ at, one, onCancelled, onBack }: { at: string; one: string; onCancelled: (doc: SalesDocument) => void; onBack: () => void }) {
  const { busy, error, run } = useRun(() => {})
  return (
    <form
      className="form document-panel"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const reason = new FormData(e.currentTarget).get('reason')
        void run(async () => onCancelled(await api<SalesDocument>(`${at}/cancel`, { body: { reason } })))
      }}
    >
      <label>
        Why is it cancelled?
        <textarea name="reason" rows={2} required minLength={3} maxLength={1000} autoFocus />
        <span className="hint">This can’t be undone. It keeps its number, and stays in the list.</span>
      </label>
      <Notice error={error} />
      <Buttons busy={busy} label={`Cancel ${one}`} onBack={onBack} />
    </form>
  )
}

function Buttons({ busy, label, onBack }: { busy: boolean; label: string; onBack: () => void }) {
  return (
    <div className="actions">
      <button type="button" className="secondary" onClick={onBack}>
        Back
      </button>
      <button type="submit" disabled={busy}>
        {busy ? 'One moment…' : label}
      </button>
    </div>
  )
}

function describe(a: Activity, doc: SalesDocument) {
  const c = { ...a.changes }
  const amount = (v: unknown) => (typeof v === 'string' ? exactMoney(v, doc.currency) : '')
  switch (a.action) {
    case 'created':
      return `started the ${doc.kind}`
    case 'status_changed':
      return `moved it from ${DOCUMENT_STATUS_LABEL[c.status?.from as DocumentStatus]} to ${DOCUMENT_STATUS_LABEL[c.status?.to as DocumentStatus]}`
    case 'issued':
      return `issued it as ${String(c.number?.to)}`
    case 'emailed':
      return 'emailed it to the customer'
    case 'cancelled':
      return `cancelled it: ${String(c.reason?.to)}`
    case 'payment_added':
      return `recorded a payment of ${amount(c.payment?.to)}`
    case 'payment_removed':
      return `removed a payment of ${amount(c.payment?.from)}`
  }
  if (c.total) c.total = { from: amount(c.total.from), to: amount(c.total.to) }
  if (c.dueOn) c.dueOn = { from: c.dueOn.from && dayText(String(c.dueOn.from)), to: c.dueOn.to && dayText(String(c.dueOn.to)) }
  return describeEdit({ ...a, changes: c }, { title: 'title', customer: 'the customer’s details', lines: 'the lines', dueOn: KINDS[doc.kind].due.toLowerCase(), terms: 'the terms', total: 'total' }, ['customer', 'lines', 'terms'])
}
