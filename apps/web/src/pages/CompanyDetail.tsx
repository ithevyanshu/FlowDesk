import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { Link } from '../nav/Link'
import { Timeline } from '../activities'
import { api, ApiError, can, formatDate, type Activity, type Page, type User } from '../api'
import { COMPANY_STATUS_LABEL, CompanyState, type Company, type CompanyStatus, type ContactListItem } from '../crm'
import { CompanyFields, readCompanyForm } from '../CrmInputs'
import { CustomFacts } from '../FieldInputs'
import { useFields } from '../fields'
import { CompanyWork } from '../CustomerWork'
import { recordVisit } from '../nav/navStore'
import { describeEdit, ErrorLine, History, Loading, useRun } from '../RecordParts'
import { UserFact } from '../UserLink'
import { Fact } from './TicketDetail'
import { RecordHeader } from '../Record'
import { useUnsaved, type Unsaved } from '../unsaved'

/** How many contacts the page shows before sending the reader to the list. */
const SHOWN = 25

/** One company: who it is, who works there, and what it's part of. */
export default function CompanyDetail({ me }: { me: User }) {
  const { ref = '' } = useParams()
  const [company, setCompany] = useState<Company | null>(null)
  const [contacts, setContacts] = useState<Page<ContactListItem> | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const unsaved = useUnsaved(company?.id, company?.updatedAt, reload)
  const rules = useFields('companies', company?.status)
  const seesContacts = can(me, 'contacts', 'read')

  useEffect(() => {
    let current = true
    const path = `/companies/${encodeURIComponent(ref)}`
    Promise.all([
      api<Company>(path),
      api<Activity[]>(`${path}/activity`),
      seesContacts ? api<Page<ContactListItem>>(`/contacts?active=true&pageSize=${SHOWN}&company=${encodeURIComponent(ref)}`) : null,
    ])
      .then(([c, log, people]) => {
        if (!current) return
        setError('')
        setCompany(c)
        setActivity(log)
        setContacts(people)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Company not found' : 'Could not load the company'))
    return () => {
      current = false
    }
  }, [ref, version, seesContacts])
  useEffect(() => {
    if (company) recordVisit({ path: `/crm/companies/${company.number}`, label: company.name, meta: company.number })
  }, [company])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/crm/companies">Back to companies</Link>
      </section>
    )
  if (!company || (ref.toUpperCase() !== company.number && ref !== company.id)) return <Loading />

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: '/crm/companies', label: 'Companies' }}
        number={company.number}
        title={company.name}
        badges={
          <>
            <CompanyState status={company.status} />
            {company.parent && (
              <span className="muted">
                Part of <Link to={`/crm/companies/${company.parent.number}`}>{company.parent.name}</Link>
              </span>
            )}
          </>
        }
      />
      <div className="detail-grid">
        <article>
          <dl className="facts plan-facts">
            {rules.show('owner') && <UserFact me={me} label="Owner" user={company.owner} none="Nobody" />}
            {rules.show('industry') && <Fact label="Industry" value={company.industry || 'Not set'} />}
            {rules.show('website') && (
              <div>
                <dt>Website</dt>
                <dd>
                  {company.website ? (
                    <a href={company.website} target="_blank" rel="noreferrer noopener">
                      {company.website.replace(/^https?:\/\/(www\.)?|\/$/g, '')}
                    </a>
                  ) : (
                    'Not set'
                  )}
                </dd>
              </div>
            )}
            {rules.show('domains') && <Fact label="Email domains" value={company.domains.join(', ') || 'Not set'} />}
          </dl>
          {rules.show('address') && company.address && <p className="prewrap">{company.address}</p>}
          {rules.show('description') && company.description && <p className="prewrap">{company.description}</p>}
          {!company.canEdit && <CustomFacts fields={rules.custom} values={company.custom} />}
          {contacts && (
            <section className="related-list" aria-labelledby="contacts-title">
              <div className="related-list-head">
                <h2 id="contacts-title">Contacts</h2>
                {can(me, 'contacts', 'create') && (
                  <Link className="button secondary small" to={`/crm/contacts/new?company=${company.number}`}>
                    Add contact
                  </Link>
                )}
              </div>
              {contacts.items.length ? (
                <ul className="link-list">
                  {contacts.items.map((c) => (
                    <li key={c.id}>
                      <Link to={`/crm/contacts/${c.id}`}>{c.name}</Link>
                      <span className="link-title">{c.jobTitle}</span>
                      <span className="muted">{c.email || c.phone}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">Nobody recorded there yet.</p>
              )}
              {contacts.total > contacts.items.length && <Link to={`/crm/contacts?company=${company.number}`}>All {contacts.total} contacts</Link>}
            </section>
          )}
          {company.parts.length > 0 && (
            <section className="related-list" aria-labelledby="parts-title">
              <div className="related-list-head">
                <h2 id="parts-title">Companies in it</h2>
              </div>
              <ul className="link-list">
                {company.parts.map((c) => (
                  <li key={c.id}>
                    <Link to={`/crm/companies/${c.number}`}>{c.number}</Link>
                    <span className="link-title">{c.name}</span>
                    <CompanyState status={c.status} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Timeline key={`activities:${company.number}`} me={me} about={{ company: company.number, companyNumber: company.number }} canAdd={company.canEdit} />
          <CompanyWork key={company.number} me={me} company={company.number} />
          <History activity={activity} describe={describe} />
        </article>
        <aside>
          {company.canEdit && <EditPanel key={unsaved.key} company={company} unsaved={unsaved} onSaved={reload} />}
          <dl className="facts">
            <Fact label="Added" value={formatDate(company.createdAt)} />
            <Fact label="Updated" value={formatDate(company.updatedAt)} />
          </dl>
        </aside>
      </div>
    </section>
  )
}

function EditPanel({ company, unsaved, onSaved }: { company: Company; unsaved: Unsaved; onSaved: () => void }) {
  const rules = useFields('companies', company.status)
  const { busy, error, run } = useRun(onSaved)
  return (
    <form
      className="edit"
      onChange={(e) => unsaved.mark(e.currentTarget)}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          await api(`/companies/${company.number}`, { method: 'PATCH', body: await readCompanyForm(form, rules.custom) })
          unsaved.clear()
        })
      }}
    >
      <CompanyFields company={company} show={rules.show} required={rules.required} custom={rules.custom} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const LABELS = { name: 'name', status: 'status', website: 'website', domains: 'email domains', industry: 'industry', address: 'address', description: 'description', owner: 'owner', parent: 'part of' }

function describe(a: Activity): string {
  const c = { ...a.changes }
  if (a.action === 'created') return `added the company${c.owner ? ` for ${String(c.owner.to)}` : ''}`
  const word = (x: unknown) => COMPANY_STATUS_LABEL[x as CompanyStatus] ?? x
  if (c.status) c.status = { from: word(c.status.from), to: word(c.status.to) }
  if (Array.isArray(c.domains?.from) && !c.domains.from.length) c.domains = { ...c.domains, from: null }
  if (Array.isArray(c.domains?.to) && !c.domains.to.length) c.domains = { ...c.domains, to: null }
  return describeEdit({ ...a, changes: c }, LABELS, ['description', 'address'])
}
