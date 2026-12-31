import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { Link } from '../nav/Link'
import { Timeline } from '../activities'
import { api, ApiError, can, formatDate, type Activity, type User } from '../api'
import { ContactState, type Contact } from '../crm'
import { ContactFields, readContactForm } from '../CrmInputs'
import { CustomFacts } from '../FieldInputs'
import { useFields } from '../fields'
import { CustomerDeals, CustomerTickets } from '../CustomerWork'
import { PortalAccess } from '../PortalAccess'
import { recordVisit } from '../nav/navStore'
import { describeEdit, ErrorLine, History, Loading, useRun } from '../RecordParts'
import { UserFact } from '../UserLink'
import { Fact } from './TicketDetail'
import { RecordHeader } from '../Record'
import { useUnsaved, type Unsaved } from '../unsaved'

/** One person at a company. */
export default function ContactDetail({ me }: { me: User }) {
  const { id = '' } = useParams()
  const [contact, setContact] = useState<Contact | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const unsaved = useUnsaved(contact?.id, contact?.updatedAt, reload)
  const rules = useFields('contacts')
  const erasing = useRun(reload, 'Could not erase the contact. Try again.')

  useEffect(() => {
    let current = true
    const path = `/contacts/${encodeURIComponent(id)}`
    Promise.all([api<Contact>(path), api<Activity[]>(`${path}/activity`)])
      .then(([c, log]) => {
        if (!current) return
        setError('')
        setContact(c)
        setActivity(log)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Contact not found' : 'Could not load the contact'))
    return () => {
      current = false
    }
  }, [id, version])
  useEffect(() => {
    if (contact) recordVisit({ path: `/crm/contacts/${contact.id}`, label: contact.name, meta: 'Contact' })
  }, [contact])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/crm/contacts">Back to contacts</Link>
      </section>
    )
  if (!contact || contact.id !== id) return <Loading />

  const erase = () => {
    if (!window.confirm(`Erase ${contact.name}? Their name, email, phone, notes, history details and what was written in activities with them are removed for good. This can’t be undone.`)) return
    void erasing.run(() => api(`/contacts/${contact.id}/erase`, { method: 'POST' }))
  }
  return (
    <section className="detail">
      <RecordHeader
        back={{ to: '/crm/contacts', label: 'Contacts' }}
        title={contact.name}
        badges={
          <>
            <ContactState contact={contact} />
            {(contact.jobTitle || contact.company) && (
              <span className="muted">
                {contact.jobTitle}
                {contact.jobTitle && contact.company && ' at '}
                {contact.company && (can(me, 'companies', 'read') ? <Link to={`/crm/companies/${contact.company.number}`}>{contact.company.name}</Link> : contact.company.name)}
              </span>
            )}
          </>
        }
      />
      <div className="detail-grid">
        <article>
          {contact.erasedAt ? (
            <p className="notice">Their personal data was erased on {formatDate(contact.erasedAt)}.</p>
          ) : (
            <dl className="facts plan-facts">
              {rules.show('email') && (
                <div>
                  <dt>Email</dt>
                  <dd>
                    {contact.email ? contact.noEmail ? contact.email : <a href={`mailto:${contact.email}`}>{contact.email}</a> : 'Not set'}
                    {contact.noEmail && <span className="error small"> Don’t email</span>}
                  </dd>
                </div>
              )}
              {rules.show('phone') && (
                <div>
                  <dt>Phone</dt>
                  <dd>
                    {contact.phone || 'Not set'}
                    {contact.noPhone && <span className="error small"> Don’t call</span>}
                  </dd>
                </div>
              )}
              {contact.account && <UserFact me={me} label="Account" user={contact.account} none="None">{contact.account.email}</UserFact>}
            </dl>
          )}
          {rules.show('notes') && contact.notes && <p className="prewrap">{contact.notes}</p>}
          {!contact.canEdit && !contact.erasedAt && <CustomFacts fields={rules.custom} values={contact.custom} />}
          <Timeline key={`activities:${contact.id}:${contact.erasedAt}`} me={me} about={{ contact: contact.id }} canAdd={contact.canEdit} />
          {can(me, 'deals', 'read') && <CustomerDeals key={`deals:${contact.id}`} query={{ contact: contact.id }} />}
          {(can(me, 'incidents', 'read') || can(me, 'requests', 'read')) && <CustomerTickets key={contact.id} query={{ contact: contact.id }} />}
          <History activity={activity} describe={describe} />
        </article>
        <aside>
          {(contact.portal || contact.canManagePortal) && <PortalAccess key={contact.id} contact={contact} onChanged={reload} />}
          {contact.canEdit && <EditPanel key={unsaved.key} contact={contact} unsaved={unsaved} onSaved={reload} />}
          <dl className="facts">
            <Fact label="Added" value={formatDate(contact.createdAt)} />
            <Fact label="Updated" value={formatDate(contact.updatedAt)} />
          </dl>
          {contact.canErase && (
            <div className="erase">
              <button type="button" className="secondary danger" disabled={erasing.busy} onClick={erase}>
                {erasing.busy ? 'Erasing…' : 'Erase personal data'}
              </button>
              <p className="hint">For someone who asks to be forgotten. If they only changed jobs, tick “Has left the company”.</p>
              <ErrorLine>{erasing.error}</ErrorLine>
            </div>
          )}
        </aside>
      </div>
    </section>
  )
}

function EditPanel({ contact, unsaved, onSaved }: { contact: Contact; unsaved: Unsaved; onSaved: () => void }) {
  const rules = useFields('contacts')
  const { busy, error, run } = useRun(onSaved)
  return (
    <form
      className="edit"
      onChange={(e) => unsaved.mark(e.currentTarget)}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          await api(`/contacts/${contact.id}`, { method: 'PATCH', body: await readContactForm(form, rules.custom) })
          unsaved.clear()
        })
      }}
    >
      <ContactFields contact={contact} show={rules.show} required={rules.required} custom={rules.custom} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const LABELS = { name: 'name', email: 'email', phone: 'phone', jobTitle: 'job title', company: 'company', account: 'account', notes: 'notes' }

function describe(a: Activity): string {
  const { active, noEmail, noPhone, seesCompanyTickets, ...c } = { ...a.changes }
  if (a.action === 'created') return `added the contact${c.company ? ` at ${String(c.company.to)}` : ''}`
  if (a.action === 'erased') return 'erased their personal data'
  if (a.action === 'portal_given') return `let them sign in to the customer portal${seesCompanyTickets?.to ? ', with their whole company’s tickets' : ''}`
  if (a.action === 'portal_password_reset') return 'gave them a new portal password'
  if (a.action === 'portal_removed') return 'ended their customer portal access'
  // An erased contact's history says only that something changed.
  if (!a.changes) return 'changed the contact'
  const said = [
    active && (active.to ? 'marked them as back' : 'marked them as having left'),
    noEmail && (noEmail.to ? 'noted not to email them' : 'cleared “don’t email”'),
    noPhone && (noPhone.to ? 'noted not to call them' : 'cleared “don’t call”'),
    seesCompanyTickets && (seesCompanyTickets.to ? 'showed them their whole company’s tickets' : 'limited them to their own tickets'),
    Object.keys(c).length > 0 && describeEdit({ ...a, changes: c }, LABELS, ['notes']),
  ]
  return said.filter(Boolean).join(', ')
}
