import { Link } from './nav/Link'
import { formatDate } from './api'
import { withTableFields, type FilterField } from './conditions'
import { customColumns, type TableInfo } from './fields'
import type { Column } from './ListTable'
import { dayKey } from './time'

export type DealStageKind = 'open' | 'won' | 'lost'
export const STAGE_KIND_LABEL: Record<DealStageKind, string> = { open: 'Open', won: 'Won', lost: 'Lost' }

export interface DealStage {
  id: string
  name: string
  position: number
  /** The chance of winning a deal there, in percent. */
  probability: number
  kind: DealStageKind
}
/** The stages in order, and what deals are valued in. Admins also get how many deals each holds. */
export interface DealStageList {
  currency: string
  stages: (DealStage & { deals?: number })[]
}
export interface DealSummary {
  currency: string
  stages: (DealStage & { count: number; value: string })[]
}

export interface Deal {
  id: string
  number: string
  title: string
  /** An exact amount as text, such as "1250000.50"; null until someone knows. */
  value: string | null
  currency: string
  /** YYYY-MM-DD. */
  expectedClose: string | null
  stage: DealStage
  company: { id: string; number: string; name: string } | null
  contact: { id: string; name: string } | null
  owner: { id: string; name: string; email: string } | null
  lostReason: string
  description: string
  closedAt: string | null
  createdAt: string
  updatedAt: string
  custom: Record<string, unknown>
  canEdit: boolean
}
export interface DealRecord extends Deal {
  /** May give it to someone else. */
  canAssign: boolean
}

/** ₹12,50,000 or $1,499.50: no empty decimals, and rupees in lakhs and crores whatever the browser's language. */
export const money = (value: string | number, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency, ...(Number(value) % 1 === 0 && { maximumFractionDigits: 0 }) }).format(Number(value))

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
/** A calendar day, the same wherever it's read. */
export const dayText = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return day.format(new Date(y, m - 1, d))
}
export const isLate = (deal: Pick<Deal, 'expectedClose' | 'stage'>) => deal.stage.kind === 'open' && !!deal.expectedClose && deal.expectedClose < dayKey(new Date())

const KIND_CLASS: Record<DealStageKind, string> = { open: 'new', won: 'resolved', lost: 'sub-cancelled' }
export function DealStageName({ stage }: { stage: Pick<DealStage, 'name' | 'kind'> }) {
  return <span className={`state ${KIND_CLASS[stage.kind]}`}>{stage.name}</span>
}

/** When it should close, said to be late once that day has gone by. */
export function CloseDate({ deal }: { deal: Pick<Deal, 'expectedClose' | 'stage'> }) {
  if (!deal.expectedClose) return <span className="muted">Not set</span>
  return isLate(deal) ? <span className="sla-due breached">{dayText(deal.expectedClose)}, past</span> : <>{dayText(deal.expectedClose)}</>
}

const none = <span className="muted">Not set</span>

/** Every column a deal list can show. */
export const dealColumns = (info?: TableInfo): Column<Deal>[] => [
  { key: 'number', label: 'Number', className: 'num', render: (d) => <Link to={`/crm/deals/${d.number}`}>{d.number}</Link> },
  { key: 'title', label: 'Title', render: (d) => d.title },
  { key: 'company', label: 'Company', render: (d) => (d.company ? <Link to={`/crm/companies/${d.company.number}`}>{d.company.name}</Link> : none) },
  { key: 'stage', label: 'Stage', render: (d) => <DealStageName stage={d.stage} />, text: (d) => d.stage.name },
  { key: 'value', label: 'Value', className: 'num', render: (d) => (d.value === null ? none : money(d.value, d.currency)) },
  { key: 'close', label: 'Expected close', className: 'when', render: (d) => <CloseDate deal={d} />, text: (d) => (d.expectedClose ? dayText(d.expectedClose) : '') },
  { key: 'owner', label: 'Owner', render: (d) => d.owner?.name ?? <span className="muted">Nobody</span> },
  { key: 'contact', label: 'Contact', render: (d) => (d.contact ? <Link to={`/crm/contacts/${d.contact.id}`}>{d.contact.name}</Link> : none), default: false },
  { key: 'probability', label: 'Chance of winning', className: 'num', render: (d) => `${d.stage.probability}%`, default: false },
  { key: 'closed', label: 'Closed', className: 'when', render: (d) => (d.closedAt ? formatDate(d.closedAt) : none), default: false },
  { key: 'opened', label: 'Added', className: 'when', render: (d) => formatDate(d.createdAt), default: false },
  { key: 'updated', label: 'Updated', className: 'when', render: (d) => formatDate(d.updatedAt), default: false },
  ...customColumns<Deal>(info),
]

const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
/** What a deal list filters on: the API's DEAL_FILTERS, plus the columns admins added. */
export const dealFilterFields = (info?: TableInfo): FilterField[] =>
  withTableFields(
    [
      text('number', 'Number'),
      text('title', 'Title'),
      text('company', 'Company'),
      text('contact', 'Contact'),
      text('stage', 'Stage'),
      { key: 'outcome', label: 'Outcome', kind: 'choice', choices: Object.entries(STAGE_KIND_LABEL).map(([value, label]) => ({ value, label })) },
      { key: 'value', label: 'Value', kind: 'number' },
      text('owner', 'Owner'),
      text('lost_reason', 'Lost reason'),
      text('description', 'Description'),
      { key: 'closed', label: 'Closed', kind: 'date' },
      { key: 'opened', label: 'Added', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
    ],
    info,
  )
