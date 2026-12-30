import { formatDate } from './api'
import type { FilterField } from './conditions'
import { dayText } from './deals'
import type { Column } from './ListTable'
import { Link } from './nav/Link'

export type DocumentKind = 'quote' | 'invoice'
export type DocumentStatus = 'draft' | 'sent' | 'accepted' | 'declined' | 'issued' | 'paid' | 'cancelled'
export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus, string> = { draft: 'Draft', sent: 'Sent', accepted: 'Accepted', declined: 'Declined', issued: 'Unpaid', paid: 'Paid', cancelled: 'Cancelled' }
/** What each kind's words are, and where it lives. */
export const KINDS = {
  quote: { path: 'quotes', one: 'quote', many: 'quotes', title: 'Quotes', due: 'Open until', statuses: ['draft', 'sent', 'accepted', 'declined', 'cancelled'] },
  invoice: { path: 'invoices', one: 'invoice', many: 'invoices', title: 'Invoices', due: 'Due', statuses: ['draft', 'issued', 'paid', 'cancelled'] },
} as const satisfies Record<DocumentKind, { statuses: readonly DocumentStatus[] } & Record<string, unknown>>

export const PAYMENT_METHOD_LABEL = { bank: 'Bank transfer', upi: 'UPI', card: 'Card', cheque: 'Cheque', cash: 'Cash', tds: 'TDS kept back', other: 'Other' } as const
export type PaymentMethod = keyof typeof PAYMENT_METHOD_LABEL

export interface DocumentListItem {
  id: string
  number: string | null
  title: string
  status: DocumentStatus
  company: { id: string; number: string; name: string }
  total: string
  balance: string
  currency: string
  issuedOn: string | null
  dueOn: string | null
  late: boolean
  ownerName: string | null
  createdAt: string
  updatedAt: string
}
export interface DocumentCustomer {
  name: string
  address: string
  gstin: string
  state: string
  attention: string
  email: string
}
export interface DocumentLine {
  description: string
  code: string
  quantity: string
  unit: string
  price: string
  discount: string
  taxRate: string
}
export interface Seller {
  name: string
  address: string
  gstin: string
  email: string
  phone: string
  bank: string
}
export interface SalesDocument extends Omit<DocumentListItem, 'company' | 'ownerName'> {
  kind: DocumentKind
  company: DocumentListItem['company'] | null
  contact: { id: string; name: string } | null
  deal: { id: string; number: string; title: string } | null
  owner: { id: string; name: string } | null
  customer: DocumentCustomer
  seller: Seller
  lines: (DocumentLine & { taxable: string; tax: string; amount: string })[]
  taxes: { label: string; rate: string; amount: string }[]
  taxKind: 'intra' | 'inter' | 'plain'
  subtotal: string
  tax: string
  paid: string
  terms: string
  cancelReason: string
  emailedAt: string | null
  payments: { id: string; amount: string; paidOn: string; method: PaymentMethod; reference: string }[]
  related: { id: string; kind: DocumentKind; number: string | null; title: string; status: DocumentStatus }[]
  moves: DocumentStatus[]
  canEdit: boolean
  canInvoice: boolean
}
export interface BillingSettings extends Seller {
  quoteTerms: string
  invoiceTerms: string
  validDays: number
  dueDays: number
  prefix: string
  currency: string
  /** GST state codes and their names. */
  states: Record<string, string>
  canEdit: boolean
}

/** With both decimals, as on paper. */
export const exactMoney = (value: string, currency: string) => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency }).format(Number(value))

const STATUS_CLASS: Record<DocumentStatus, string> = { draft: 'new', sent: 'in_progress', issued: 'in_progress', accepted: 'resolved', paid: 'resolved', declined: 'sub-cancelled', cancelled: 'sub-cancelled' }
export function DocumentState({ status, late, kind }: { status: DocumentStatus; late?: boolean; kind: DocumentKind }) {
  if (late) return <span className="state on_hold">{kind === 'quote' ? 'Expired' : 'Overdue'}</span>
  return <span className={`state ${STATUS_CLASS[status]}`}>{DOCUMENT_STATUS_LABEL[status]}</span>
}

export const documentPath = (kind: DocumentKind, d: { id: string; number: string | null }) => `/crm/${KINDS[kind].path}/${d.number ?? d.id}`

const none = <span className="muted">None</span>
const day = (value: string | null) => (value ? dayText(value) : none)
export const documentColumns = (kind: DocumentKind): Column<DocumentListItem>[] => [
  { key: 'number', label: 'Number', className: 'num', render: (d) => <Link to={documentPath(kind, d)}>{d.number ?? 'Not issued'}</Link>, text: (d) => d.number ?? 'Not issued' },
  { key: 'title', label: 'Title', className: 'title', render: (d) => d.title },
  { key: 'company', label: 'Company', render: (d) => <Link to={`/crm/companies/${d.company.number}`}>{d.company.name}</Link>, text: (d) => d.company.name },
  { key: 'status', label: 'Status', render: (d) => <DocumentState kind={kind} status={d.status} late={d.late} />, text: (d) => DOCUMENT_STATUS_LABEL[d.status] },
  { key: 'total', label: 'Total', className: 'num', render: (d) => exactMoney(d.total, d.currency) },
  ...(kind === 'invoice' ? [{ key: 'balance', label: 'Still to pay', className: 'num', render: (d: DocumentListItem) => (d.status === 'issued' ? exactMoney(d.balance, d.currency) : none) }] : []),
  { key: 'issued', label: kind === 'invoice' ? 'Issued' : 'Sent', className: 'when', render: (d) => day(d.issuedOn) },
  { key: 'due', label: KINDS[kind].due, className: 'when', render: (d) => day(d.dueOn) },
  { key: 'owner', label: 'Owner', render: (d) => d.ownerName ?? <span className="muted">Nobody</span>, default: false },
  { key: 'created', label: 'Added', className: 'when', render: (d) => formatDate(d.createdAt), default: false },
  { key: 'updated', label: 'Updated', className: 'when', render: (d) => formatDate(d.updatedAt), default: false },
  { key: 'sys_id', label: 'Sys ID', render: (d) => <code>{d.id}</code>, default: false },
]
export const documentFilterFields = (kind: DocumentKind): FilterField[] => [
  { key: 'number', label: 'Number', kind: 'text' },
  { key: 'title', label: 'Title', kind: 'text' },
  { key: 'company', label: 'Company', kind: 'text' },
  { key: 'status', label: 'Status', kind: 'choice', choices: KINDS[kind].statuses.map((value) => ({ value, label: DOCUMENT_STATUS_LABEL[value] })) },
  { key: 'total', label: 'Total', kind: 'number' },
  ...(kind === 'invoice' ? [{ key: 'balance', label: 'Still to pay', kind: 'number' } satisfies FilterField] : []),
  { key: 'created', label: 'Added', kind: 'date' },
  { key: 'updated', label: 'Updated', kind: 'date' },
  { key: 'sys_id', label: 'Sys ID', kind: 'text' },
]
