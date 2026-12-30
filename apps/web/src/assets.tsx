import { Link } from 'react-router'
import { can, type CatalogField, formatDate, setsUp, type User } from './api'
import { withTableFields, type FilterField } from './conditions'
import { customColumns, type TableField, type TableInfo } from './fields'
import type { Column } from './ListTable'
import type { LinkedRecord } from './RecordParts'

export type AssetStatus = 'in_use' | 'in_stock' | 'retired'
export type AssetRelationType = 'depends_on' | 'runs_on' | 'connects_to'

export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = { in_use: 'In use', in_stock: 'In stock', retired: 'Retired' }
/** A relationship as it reads from one end, and from the other. */
export const RELATION_LABEL: Record<AssetRelationType, [forward: string, back: string]> = {
  depends_on: ['Depends on', 'Needed by'],
  runs_on: ['Runs on', 'Hosts'],
  connects_to: ['Connects to', 'Connected from'],
}

/** An asset in a list or a link. */
export interface AssetBrief {
  id: string
  tag: string
  name: string
  className: string
  status: AssetStatus
}
/** An asset that stops with another, and the one it was reached through. */
export interface Affected extends AssetBrief {
  through: { tag: string; name: string }
}

export interface AssetListItem extends AssetBrief {
  serial: string
  location: string
  ownerName: string | null
  groupName: string | null
  /** Only for people who may see companies. */
  companyName?: string | null
  createdAt: string
  updatedAt: string
  custom: Record<string, unknown>
}

export interface AssetClass {
  id: string
  name: string
  fields: CatalogField[]
  active: boolean
  count: number
}

export interface AssetRelated {
  type: AssetRelationType
  /** The other asset is the one it's said from. */
  reverse: boolean
  asset: AssetBrief
}

export interface Asset {
  id: string
  tag: string
  name: string
  status: AssetStatus
  serial: string
  location: string
  description: string
  attributes: Record<string, unknown>
  custom: Record<string, unknown>
  createdAt: string
  updatedAt: string
  class: { id: string; name: string; fields: CatalogField[] }
  owner: { id: string; name: string; email: string } | null
  group: { id: string; name: string } | null
  company: { id: string; number: string; name: string } | null
  relations: AssetRelated[]
  tickets: (LinkedRecord & { createdAt: string })[]
  changes: (LinkedRecord & { createdAt: string })[]
  problems: (LinkedRecord & { createdAt: string })[]
  affects: Affected[]
  canEdit: boolean
}

const STATE_CLASS: Record<AssetStatus, string> = { in_use: 'resolved', in_stock: 'new', retired: 'sub-cancelled' }
export function AssetState({ status }: { status: AssetStatus }) {
  return <span className={`state ${STATE_CLASS[status]}`}>{ASSET_STATUS_LABEL[status]}</span>
}

/** A class's own fields in the shape CustomInputs and CustomFacts take. */
export const classFields = (fields: CatalogField[]): TableField[] =>
  fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type === 'select' ? 'choice' : f.type,
    options: f.options ?? [],
    mandatory: !!f.required,
    builtIn: false,
    core: false,
    help: '',
    onCreate: true,
    onUpdate: true,
    active: true,
    hidden: false,
    states: {},
    kind: f.type === 'select' ? 'choice' : f.type,
    fixed: false,
    listed: false,
  }))

/** Every column an asset list can show. */
export const assetColumns = (me: User, info?: TableInfo): Column<AssetListItem>[] => [
  { key: 'tag', label: 'Asset tag', className: 'num', render: (a) => <Link to={`/assets/${a.tag}`}>{a.tag}</Link> },
  { key: 'name', label: 'Name', render: (a) => a.name },
  { key: 'class', label: 'Class', render: (a) => a.className },
  { key: 'status', label: 'Status', render: (a) => <AssetState status={a.status} />, text: (a) => ASSET_STATUS_LABEL[a.status] },
  { key: 'owner', label: 'Owner', render: (a) => a.ownerName ?? <span className="muted">Nobody</span> },
  { key: 'group', label: 'Support group', render: (a) => a.groupName ?? <span className="muted">None</span> },
  ...(can(me, 'companies', 'read') ? [{ key: 'company', label: 'Company', render: (a: AssetListItem) => a.companyName ?? <span className="muted">None</span> }] : []),
  { key: 'location', label: 'Location', render: (a) => a.location || <span className="muted">Not set</span> },
  { key: 'serial', label: 'Serial number', render: (a) => a.serial || <span className="muted">Not set</span>, default: false },
  { key: 'opened', label: 'Added', className: 'when', render: (a) => formatDate(a.createdAt), default: false },
  { key: 'updated', label: 'Updated', className: 'when', render: (a) => formatDate(a.updatedAt), default: false },
  ...customColumns<AssetListItem>(info),
]

/** What an asset list filters on: the API's ASSET_FILTERS, plus the columns admins added. */
export function assetFilterFields(me: User, info?: TableInfo): FilterField[] {
  const text = (key: string, label: string): FilterField => ({ key, label, kind: 'text' })
  return withTableFields(
    [
      text('tag', 'Asset tag'),
      text('name', 'Name'),
      text('class', 'Class'),
      { key: 'status', label: 'Status', kind: 'choice', choices: Object.entries(ASSET_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
      text('owner', 'Owner'),
      text('group', 'Support group'),
      ...(can(me, 'companies', 'read') ? [text('company', 'Company')] : []),
      text('location', 'Location'),
      text('serial', 'Serial number'),
      text('description', 'Description'),
      { key: 'opened', label: 'Added', kind: 'date' },
      { key: 'updated', label: 'Updated', kind: 'date' },
    ],
    info,
  )
}

/** The pages an asset page leads to. */
export const assetLinks = (user: User) => [
  ...(setsUp(user, 'assets') ? [{ to: '/asset-classes', label: 'Asset classes' }] : []),
  ...(user.access?.changes?.read ? [{ to: '/changes', label: 'Changes' }] : []),
]
