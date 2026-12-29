import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import { api, ApiError, isCustomer, type Page, type User } from './api'
import { COMPANY_STATUS_LABEL, type Company, type CompanyBrief, type Contact } from './crm'
import { CustomInputs } from './FieldInputs'
import { readCustom, type TableField } from './fields'

/** Runs `load` a moment after typing stops, and drops answers that come back late. */
export function useLookup<T>(key: string, load: () => Promise<T>, none: T): T {
  const [found, setFound] = useState<{ key: string; value: T } | null>(null)
  useEffect(() => {
    if (!key) return
    let current = true
    const timer = setTimeout(() => {
      load()
        .then((value) => current && setFound({ key, value }))
        .catch(() => {})
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
    // `key` holds everything `load` reads.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return key && found ? found.value : none
}

export const companyText = (c: { name: string; number: string }) => `${c.name} (${c.number})`
const PICKED = /\((ACC\d{7,})\)\s*$/i
/** The number of a company picked from the list, or typed as such. */
export const COMPANY_NUMBER_IN = /(?:^|\()(ACC\d{7,})\)?\s*$/i

/** Picks a company by name or number: suggestions come as you type. */
export function CompanyPicker({ label, name, value, onChange, exclude, required, disabled, hint }: { label: string; name: string; value: string; onChange: (text: string) => void; exclude?: string; required?: boolean; disabled?: boolean; hint?: string }) {
  const list = useId()
  const q = PICKED.test(value) ? '' : value.trim()
  const found = useLookup(q, () => api<Page<CompanyBrief>>(`/companies?pageSize=10&q=${encodeURIComponent(q)}`).then((p) => p.items), [])
  return (
    <label>
      {label}
      <input name={name} list={list} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Name or number" autoComplete="off" required={required} disabled={disabled} maxLength={230} />
      <datalist id={list}>
        {found
          .filter((c) => c.number !== exclude)
          .map((c) => (
            <option key={c.id} value={companyText(c)} />
          ))}
      </datalist>
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

/** The number of the company typed or picked: a name works when only one company has it. */
export async function readCompany(text: string): Promise<string | null> {
  const typed = text.trim()
  if (!typed) return null
  const picked = PICKED.exec(typed)?.[1] ?? /^ACC\d{7,}$/i.exec(typed)?.[0]
  if (picked) return picked
  const { items } = await api<Page<CompanyBrief>>(`/companies?pageSize=10&q=${encodeURIComponent(typed)}`)
  const same = items.filter((c) => c.name.toLowerCase() === typed.toLowerCase())
  const [only] = same.length ? same : items
  if ((same.length || items.length) === 1) return only.number
  throw new ApiError(400, items.length ? `More than one company fits “${typed}”: pick one from the list` : `No company called “${typed}”: add it first`)
}

/** Every field of a company. Says when one like it is here already; it can be saved all the same. */
export function CompanyFields({ company, show, required, custom }: { company?: Company; show: (key: string) => boolean; required: (key: string) => boolean; custom: TableField[] }) {
  const [people, setPeople] = useState<(User & { active: boolean })[]>([])
  const [name, setName] = useState(company?.name ?? '')
  const [domains, setDomains] = useState(company?.domains.join(', ') ?? '')
  const [parent, setParent] = useState(company?.parent ? companyText(company.parent) : '')
  useEffect(() => {
    api<(User & { active: boolean })[]>('/users')
      .then((u) => setPeople(u.filter((p) => p.active && !isCustomer(p))))
      // Sales people don't see the directory, but can still say a company is theirs.
      .catch(() =>
        api<User>('/me')
          .then((me) => setPeople([{ ...me, active: true }]))
          .catch(() => {}),
      )
  }, [])
  const query = new URLSearchParams({ name: name.trim(), domains, ...(company && { not: company.id }) }).toString()
  // While editing, only what was changed can bring up another company.
  const changed = company ? name.trim() !== company.name || domains !== company.domains.join(', ') : name.trim().length > 1 || !!domains
  const like = useLookup(changed ? query : '', () => api<CompanyBrief[]>(`/companies/similar?${query}`), [])
  // The company's own owner stays choosable once they've left.
  const owners = company?.owner && !people.some((p) => p.id === company.owner!.id) ? [company.owner, ...people] : people
  return (
    <>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {like.length > 0 && (
        <p className="notice" aria-live="polite">
          Is it one of these, here already?{' '}
          {like.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ', '}
              <Link to={`/crm/companies/${c.number}`}>{c.name}</Link>
            </span>
          ))}
        </p>
      )}
      <label>
        Status
        <select name="status" defaultValue={company?.status ?? 'prospect'}>
          {Object.entries(COMPANY_STATUS_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </label>
      {show('website') && (
        <label>
          Website
          <input name="website" maxLength={300} defaultValue={company?.website} required={required('website')} placeholder="https://acme.com" />
        </label>
      )}
      {show('domains') && (
        <label>
          Email domains
          <input name="domains" maxLength={2000} value={domains} onChange={(e) => setDomains(e.target.value)} required={required('domains')} placeholder="acme.com, acme.in" />
          <span className="hint">What comes after the @ in its people’s addresses.</span>
        </label>
      )}
      {show('industry') && (
        <label>
          Industry
          <input name="industry" maxLength={120} defaultValue={company?.industry} required={required('industry')} />
        </label>
      )}
      {show('owner') && (
        <label>
          Owner
          <select name="ownerId" key={`owner:${owners.length}`} defaultValue={company?.owner?.id ?? ''} required={required('owner')}>
            <option value="">Nobody</option>
            {owners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.email})
              </option>
            ))}
          </select>
        </label>
      )}
      {show('parent') && <CompanyPicker label="Part of" name="parent" value={parent} onChange={setParent} exclude={company?.number} required={required('parent')} />}
      {show('address') && (
        <label>
          Address
          <textarea name="address" rows={2} maxLength={1000} defaultValue={company?.address} required={required('address')} />
        </label>
      )}
      {show('description') && (
        <label>
          Description
          <textarea name="description" rows={3} maxLength={20000} defaultValue={company?.description} required={required('description')} />
        </label>
      )}
      <CustomInputs fields={custom} values={company?.custom} required={required} />
    </>
  )
}

const textOf = (form: FormData) => (k: string) => (form.has(k) ? String(form.get(k)).trim() : undefined)
const idOrNone = (form: FormData, k: string) => (form.has(k) ? String(form.get(k)) || null : undefined)
export const companyOf = async (form: FormData, k: string) => (form.has(k) ? readCompany(String(form.get(k))) : undefined)

/** What CompanyFields hold, for a request body. */
export async function readCompanyForm(form: FormData, custom: TableField[]) {
  const text = textOf(form)
  return {
    name: text('name'),
    status: text('status'),
    website: text('website'),
    domains: text('domains')?.split(/[,;\s]+/).filter(Boolean),
    industry: text('industry'),
    ownerId: idOrNone(form, 'ownerId'),
    parent: await companyOf(form, 'parent'),
    address: text('address'),
    description: text('description'),
    custom: readCustom(form, custom),
  }
}

interface SimilarContacts {
  contacts: { id: string; name: string; active: boolean; companyName: string | null }[]
  companies: { id: string; number: string; name: string }[]
}

/** Every field of a contact. Says who has the same address, and offers the company it belongs to. */
export function ContactFields({
  contact,
  company: from,
  show,
  required,
  custom,
}: {
  contact?: Contact
  /** The company a new contact is added from. */
  company?: { name: string; number: string }
  show: (key: string) => boolean
  required: (key: string) => boolean
  custom: TableField[]
}) {
  const [people, setPeople] = useState<User[]>([])
  const [email, setEmail] = useState(contact?.email ?? '')
  const at = contact?.company ?? from
  const [company, setCompany] = useState(at ? companyText(at) : '')
  useEffect(() => {
    api<User[]>('/users')
      .then((all) => setPeople(all.filter((p) => !isCustomer(p))))
      .catch(() => {})
  }, [])
  const address = email.trim()
  const query = new URLSearchParams({ email: address, ...(contact && { not: contact.id }) }).toString()
  const like = useLookup(address !== (contact?.email ?? '') && /^\S+@\S+\.\S+$/.test(address) ? query : '', () => api<SimilarContacts>(`/contacts/similar?${query}`), { contacts: [], companies: [] })
  const accounts = contact?.account && !people.some((p) => p.id === contact.account!.id) ? [contact.account, ...people] : people
  return (
    <>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={200} defaultValue={contact?.name} />
      </label>
      {show('email') && (
        <label>
          Email
          <input name="email" type="email" maxLength={320} value={email} onChange={(e) => setEmail(e.target.value)} required={required('email')} />
        </label>
      )}
      {like.contacts.length > 0 && (
        <p className="notice" aria-live="polite">
          This address is here already:{' '}
          {like.contacts.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ', '}
              <Link to={`/crm/contacts/${c.id}`}>{c.name}</Link>
              {c.companyName && ` at ${c.companyName}`}
            </span>
          ))}
        </p>
      )}
      {show('phone') && (
        <label>
          Phone
          <input name="phone" type="tel" maxLength={60} defaultValue={contact?.phone} required={required('phone')} />
        </label>
      )}
      {show('job_title') && (
        <label>
          Job title
          <input name="jobTitle" maxLength={200} defaultValue={contact?.jobTitle} required={required('job_title')} />
        </label>
      )}
      {show('company') && <CompanyPicker label="Company" name="company" value={company} onChange={setCompany} required={required('company')} />}
      {show('company') && !company && like.companies.length > 0 && (
        <p className="hint">
          Their address belongs to{' '}
          {like.companies.map((c) => (
            <button key={c.id} type="button" className="link" onClick={() => setCompany(companyText(c))}>
              {c.name}
            </button>
          ))}
        </p>
      )}
      {show('account') && !contact?.portal && accounts.length > 0 && (
        <label>
          Account
          <select name="userId" key={`account:${accounts.length}`} defaultValue={contact?.account?.id ?? ''} required={required('account')}>
            <option value="">None</option>
            {accounts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.email})
              </option>
            ))}
          </select>
          <span className="hint">If they also work in this workspace.</span>
        </label>
      )}
      <label className="check">
        <input type="checkbox" name="noEmail" defaultChecked={contact?.noEmail} /> Asked not to be emailed
      </label>
      <label className="check">
        <input type="checkbox" name="noPhone" defaultChecked={contact?.noPhone} /> Asked not to be called
      </label>
      {contact && (
        <label className="check">
          <input type="checkbox" name="left" defaultChecked={!contact.active} /> Has left the company
        </label>
      )}
      {show('notes') && (
        <label>
          Notes
          <textarea name="notes" rows={3} maxLength={20000} defaultValue={contact?.notes} required={required('notes')} />
        </label>
      )}
      <CustomInputs fields={custom} values={contact?.custom} required={required} />
    </>
  )
}

/** What ContactFields hold, for a request body. */
export async function readContactForm(form: FormData, custom: TableField[]) {
  const text = textOf(form)
  return {
    name: text('name'),
    email: text('email'),
    phone: text('phone'),
    jobTitle: text('jobTitle'),
    company: await companyOf(form, 'company'),
    userId: idOrNone(form, 'userId'),
    noEmail: form.has('noEmail'),
    noPhone: form.has('noPhone'),
    active: !form.has('left'),
    notes: text('notes'),
    custom: readCustom(form, custom),
  }
}
