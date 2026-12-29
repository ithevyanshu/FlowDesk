import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Link } from '../nav/Link'
import { useHere } from '../nav/addresses'
import { api } from '../api'
import type { Company, Contact } from '../crm'
import { ContactFields, readContactForm } from '../CrmInputs'
import { useFields } from '../fields'
import { Notice, RecordHeader } from '../Record'
import { useRun } from '../RecordParts'

/** Adds a contact; `?company=ACC0001001` starts with their company filled in. */
export default function NewContact() {
  const navigate = useNavigate()
  const here = useHere()
  const [params] = useSearchParams()
  const from = params.get('company')
  const [company, setCompany] = useState<Company | null>(null)
  const [ready, setReady] = useState(!from)
  const rules = useFields('contacts')
  const { busy, error, run } = useRun(() => {}, 'Could not add the contact')
  useEffect(() => {
    if (!from) return
    api<Company>(`/companies/${encodeURIComponent(from)}`)
      .then(setCompany)
      .catch(() => {})
      .finally(() => setReady(true))
  }, [from])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const body = await readContactForm(form, rules.custom)
      const made = await api<Contact>('/contacts', { body })
      void navigate(here(company ? `/crm/companies/${company.number}` : `/crm/contacts/${made.id}`))
    })
  }
  const back = company ? { to: `/crm/companies/${company.number}`, label: company.name } : { to: '/crm/contacts', label: 'Contacts' }
  return (
    <section className="narrow">
      <RecordHeader back={back} title="New contact" meta="To add many at once, import a file." />
      {!ready ? (
        <p className="muted">Loading…</p>
      ) : (
        <form className="form" onSubmit={submit}>
          <ContactFields company={company ?? undefined} show={rules.show} required={rules.required} custom={rules.custom} />
          <Notice error={error} />
          <div className="actions">
            <Link className="button secondary" to={back.to}>
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {busy ? 'Adding…' : 'Add contact'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
