import { useEffect, useState } from 'react'
import { api, can, type Page, type User } from './api'
import { COMPANY_NUMBER_IN, CompanyPicker, companyText, readCompany } from './CrmInputs'
import type { ContactListItem } from './crm'

interface Mention {
  id: string
  name: string
}
interface CompanyMention extends Mention {
  number: string
}
/** As many of a company's contacts as the form lists. */
const LISTED = 100

/** The customer a ticket is for: a company, then someone there. Only for people who may see companies. */
export function CustomerFields({
  me,
  company,
  contact,
  companyOff,
  contactOff,
  required,
  hint,
}: {
  me: User
  company?: CompanyMention | null
  contact?: Mention | null
  companyOff?: boolean
  contactOff?: boolean
  /** Whether there has to be a company. */
  required?: boolean
  hint?: string
}) {
  const was = company ? companyText(company) : ''
  const [text, setText] = useState(was)
  const [contactId, setContactId] = useState(contact?.id ?? '')
  const [loaded, setLoaded] = useState<{ number: string; page: Page<ContactListItem> } | null>(null)
  const number = COMPANY_NUMBER_IN.exec(text)?.[1]
  const seesContacts = can(me, 'contacts', 'read')
  useEffect(() => {
    if (!number || !seesContacts) return
    let current = true
    api<Page<ContactListItem>>(`/contacts?active=true&pageSize=${LISTED}&company=${number}`)
      .then((page) => current && setLoaded({ number, page }))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [number, seesContacts])

  const there: Mention[] = number && loaded?.number === number ? loaded.page.items : []
  // The one it has now stays on offer, though they may have left since.
  const people = contact && text === was && !there.some((p) => p.id === contact.id) ? [contact, ...there] : there
  return (
    <>
      <CompanyPicker
        label="Company"
        name="company"
        value={text}
        disabled={companyOff}
        required={required}
        hint={hint}
        onChange={(next) => {
          setText(next)
          setContactId(next === was ? (contact?.id ?? '') : '')
        }}
      />
      {seesContacts && (people.length > 0 || number) && (
        <label>
          Contact
          <select name="contactId" value={contactId} onChange={(e) => setContactId(e.target.value)} disabled={contactOff}>
            <option value="">Nobody in particular</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {there.length > 0 && loaded!.page.total > LISTED && <span className="hint">Showing the first {LISTED} of {loaded!.page.total}.</span>}
        </label>
      )}
    </>
  )
}

/** What CustomerFields hold; null for a field left empty, nothing for one that wasn't there to fill in. */
export async function readCustomer(form: FormData) {
  // A company that's fixed (a deal's) isn't sent; who it's for there still is.
  if (!form.has('company')) return form.has('contactId') ? { contactId: String(form.get('contactId')) || null } : {}
  const company = await readCompany(String(form.get('company')))
  // No contact list shows without a company: then there's no contact either.
  return { company, contactId: String(form.get('contactId') ?? '') || null }
}

/** Several companies, each added by picking it: the ones an SLA definition is for. */
export function CompaniesField({ label, hint, companies, disabled }: { label: string; hint: string; companies: CompanyMention[]; disabled?: boolean }) {
  const [chosen, setChosen] = useState(() => companies.map((c) => ({ number: c.number, text: companyText(c) })))
  const [text, setText] = useState('')
  return (
    <fieldset>
      <legend>{label}</legend>
      {chosen.length > 0 && (
        <ul className="link-list">
          {chosen.map((c) => (
            <li key={c.number}>
              <input type="hidden" name="companies" value={c.number} />
              <span className="link-title">{c.text}</span>
              {!disabled && (
                <button type="button" className="link" onClick={() => setChosen(chosen.filter((o) => o !== c))} aria-label={`Remove ${c.text}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <CompanyPicker
          label={chosen.length ? 'Add another company' : 'Add a company'}
          name="companyText"
          hint={hint}
          value={text}
          onChange={(next) => {
            const number = COMPANY_NUMBER_IN.exec(next)?.[1].toUpperCase()
            if (!number) return setText(next)
            if (!chosen.some((c) => c.number === number)) setChosen([...chosen, { number, text: next }])
            setText('')
          }}
        />
      )}
    </fieldset>
  )
}

/** The numbers CompaniesField holds, and one typed but not picked. */
export async function readCompanies(form: FormData) {
  const typed = await readCompany(String(form.get('companyText') ?? ''))
  return [...new Set([...form.getAll('companies').map(String), ...(typed ? [typed.toUpperCase()] : [])])]
}
