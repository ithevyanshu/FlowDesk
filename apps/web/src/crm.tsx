import { Link } from './nav/Link'
import { formatDate } from './api'
import { withTableFields, type FilterField } from './conditions'
import { customColumns, type TableInfo } from './fields'
import type { Column } from './ListTable'

export type CompanyStatus = 'prospect' | 'customer' | 'former'
export const COMPANY_STATUS_LABEL: Record<CompanyStatus, string> = { prospect: 'Prospect', customer: 'Customer', former: 'Former customer' }

/** A company in a list or a link. */
export interface CompanyBrief {
  id: string
  number: string
  name: string
  status: CompanyStatus
}
export interface CompanyListItem extends CompanyBrief {
  website: string
  domains: string[]
  industry: string
  ownerName: string | null
  parentName: string | null
  contactCount: number
  createdAt: string
  updatedAt: string
  custom: Record<string, unknown>
}
export interface Company extends CompanyBrief {
  website: string
  domains: string[]
  industry: string
  address: string
  description: string
  custom: Record<string, unknown>
  owner: { id: string; name: string; email: string } | null
  parent: CompanyBrief | null
  parts: CompanyBrief[]
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface ContactListItem {
  id: string
  name: string
  email: string | null
  phone: string
  jobTitle: string
  company: { id: string; number: string; name: string } | null
  noEmail: boolean
  noPhone: boolean
  active: boolean
  createdAt: string
  updatedAt: string
  custom: Record<string, unknown>
}
export interface Contact extends Omit<ContactListItem, 'company'> {
  company: CompanyBrief | null
  account: { id: string; name: string; email: string } | null
  /** How they sign in to the customer portal; null when they can't. */
  portal: { companyTickets: boolean } | null
  canManagePortal: boolean
  notes: string
  erasedAt: string | null
  canEdit: boolean
  canErase: boolean
}

const STATE_CLASS: Record<CompanyStatus, string> = { prospect: 'new', customer: 'resolved', former: 'sub-cancelled' }
export function CompanyState({ status }: { status: CompanyStatus }) {
  return <span className={`state ${STATE_CLASS[status]}`}>{COMPANY_STATUS_LABEL[status]}</span>
}
/** Said only when they've gone, or were erased. */
export function ContactState({ contact }: { contact: { active: boolean; erasedAt?: string | null } }) {
  if (contact.active) return null
  return <span className="state sub-cancelled">{contact.erasedAt ? 'Erased' : 'Has left'}</span>
}

const none = <span className="muted">Not set</span>

/** Every column a company list can show. */
export const companyColumns = (info?: TableInfo): Column<CompanyListItem>[] => [
  { key: 'number', label: 'Number', className: 'num', render: (c) => <Link to={`/crm/companies/${c.number}`}>{c.number}</Link> },
  { key: 'name', label: 'Name', render: (c) => c.name },
  { key: 'status', label: 'Status', render: (c) => <CompanyState status={c.status} />, text: (c) => COMPANY_STATUS_LABEL[c.status] },
  { key: 'industry', label: 'Industry', render: (c) => c.industry || none },
  { key: 'owner', label: 'Owner', render: (c) => c.ownerName ?? <span className="muted">Nobody</span> },
  { key: 'contacts', label: 'Contacts', render: (c) => c.contactCount },
  { key: 'domains', label: 'Email domains', render: (c) => c.domains.join(', ') || none, default: false },
  { key: 'website', label: 'Website', render: (c) => c.website || none, default: false },
  { key: 'parent', label: 'Part of', render: (c) => c.parentName ?? <span className="muted">None</span>, default: false },
  { key: 'opened', label: 'Added', className: 'when', render: (c) => formatDate(c.createdAt), default: false },
  { key: 'updated', label: 'Updated', className: 'when', render: (c) => formatDate(c.updatedAt), default: false },
  ...customColumns<CompanyListItem>(info),
]

const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
/** What a company list filters on: the API's COMPANY_FILTERS, plus the columns admins added. */
export const companyFilterFields = (info?: TableInfo): FilterField[] =>
  withTableFields(
    [
      text('number', 'Number'),
      text('name', 'Name'),
      { key: 'status', label: 'Status', kind: 'choice', choices: Object.entries(COMPANY_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
      text('industry', 'Industry'),
      text('owner', 'Owner'),
      text('domains', 'Email domains'),
      text('website', 'Website'),
      text('parent', 'Part of'),
      text('address', 'Address'),
      text('description', 'Description'),
      { key: 'contacts', label: 'Contacts', kind: 'number' },
      { key: 'opened', label: 'Added', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
    ],
    info,
  )

/** Every column a contact list can show. */
export const contactColumns = (info?: TableInfo): Column<ContactListItem>[] => [
  {
    key: 'name',
    label: 'Name',
    render: (c) => (
      <>
        <Link to={`/crm/contacts/${c.id}`}>{c.name}</Link> <ContactState contact={c} />
      </>
    ),
  },
  { key: 'company', label: 'Company', render: (c) => (c.company ? <Link to={`/crm/companies/${c.company.number}`}>{c.company.name}</Link> : <span className="muted">None</span>) },
  { key: 'job_title', label: 'Job title', render: (c) => c.jobTitle || none },
  { key: 'email', label: 'Email', render: (c) => c.email || none },
  { key: 'phone', label: 'Phone', render: (c) => c.phone || none },
  { key: 'opened', label: 'Added', className: 'when', render: (c) => formatDate(c.createdAt), default: false },
  { key: 'updated', label: 'Updated', className: 'when', render: (c) => formatDate(c.updatedAt), default: false },
  ...customColumns<ContactListItem>(info),
]

/** What a contact list filters on: the API's CONTACT_FILTERS, plus the columns admins added. */
export const contactFilterFields = (info?: TableInfo): FilterField[] =>
  withTableFields(
    [
      text('name', 'Name'),
      text('email', 'Email'),
      text('phone', 'Phone'),
      text('job_title', 'Job title'),
      text('company', 'Company'),
      { key: 'no_email', label: 'Don’t email', kind: 'boolean' },
      { key: 'no_phone', label: 'Don’t call', kind: 'boolean' },
      text('notes', 'Notes'),
      { key: 'opened', label: 'Added', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
    ],
    info,
  )
