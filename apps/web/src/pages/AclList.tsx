import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  api,
  ApiError,
  ACCESS_TABLE_LABEL,
  ACCESS_TABLES,
  ACL_OPERATIONS,
  CONDITION_LABEL,
  OPERATION_LABEL,
  ROLE_LABEL,
  type AclRule,
  type AclRuleList,
  type AccessTable,
  type User,
} from '../api'
import { ListTable, type Column } from '../ListTable'
import { fieldLabel } from '../acl'
import { Notice, RecordHeader } from '../Record'

/**
 * Admin: every access control rule. Someone may read, create or write a table's records when an
 * active rule names one of their roles and its condition holds; field rules narrow one field.
 */
export default function AclList({ me }: { me: User }) {
  const [params, setParams] = useSearchParams()
  const table = (params.get('table') as AccessTable | null) ?? ''
  const [data, setData] = useState<AclRuleList | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    api<AclRuleList>('/acl-rules')
      .then(setData)
      .catch(() => setError('Could not load the access rules'))
  }, [])

  // Table, then read, create, write; whole-record rules before the fields they cover.
  const rows = useMemo(
    () =>
      (data?.rules ?? [])
        .filter((r) => !table || r.table === table)
        .toSorted(
          (a, b) =>
            ACCESS_TABLES.indexOf(a.table) - ACCESS_TABLES.indexOf(b.table) ||
            ACL_OPERATIONS.indexOf(a.operation) - ACL_OPERATIONS.indexOf(b.operation) ||
            Number(!!a.field) - Number(!!b.field) ||
            (a.field ?? '').localeCompare(b.field ?? ''),
        ),
    [data, table],
  )

  const columns: Column<AclRule>[] = [
    {
      key: 'rule',
      label: 'Rule',
      render: (r) => (
        <>
          <Link to={`/acl/${r.id}`}>
            {ACCESS_TABLE_LABEL[r.table]}: {OPERATION_LABEL[r.operation].toLowerCase()}
          </Link>
          {r.field && <span className="meta">Field: {fieldLabel(data, r)}</span>}
        </>
      ),
    },
    { key: 'table', label: 'Table', render: (r) => ACCESS_TABLE_LABEL[r.table], default: false },
    { key: 'operation', label: 'Operation', render: (r) => OPERATION_LABEL[r.operation], default: false },
    { key: 'field', label: 'Field', render: (r) => fieldLabel(data, r) ?? <span className="muted">Whole record</span>, default: false },
    { key: 'roles', label: 'Roles', render: (r) => (r.roles.length ? r.roles.map((x) => ROLE_LABEL[x]).join(', ') : <span className="muted">Everyone</span>) },
    { key: 'condition', label: 'Which records', render: (r) => CONDITION_LABEL[r.condition] },
    { key: 'description', label: 'Description', render: (r) => <span className="muted">{r.description}</span> },
    {
      key: 'status',
      label: 'Status',
      render: (r) => (r.locked ? 'Built in' : r.active ? 'Active' : <span className="muted">Inactive</span>),
    },
  ]

  async function reset() {
    if (!window.confirm('Put back the rules FlowDesk starts with? Rules you added or changed are replaced.')) return
    setError('')
    try {
      setData(await api<AclRuleList>('/acl-rules/reset', { method: 'POST' }))
      setNotice('The default rules are back.')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not reset the rules')
    }
  }

  return (
    <section>
      <RecordHeader
        title="Access control"
        meta="Who may read, create and change each table, and which records and fields. Someone with several roles gets what any of them allows."
        actions={
          <>
            <button type="button" className="secondary" onClick={reset}>
              Reset to defaults
            </button>
            <Link className="button" to={`/acl/new${table ? `?table=${table}` : ''}`}>
              New rule
            </Link>
          </>
        }
        related={[
          { to: '/users', label: 'Users' },
          { to: '/groups', label: 'Groups' },
        ]}
      />
      <div className="filters">
        <label>
          Table
          <select value={table} onChange={(e) => setParams(e.target.value ? { table: e.target.value } : {})}>
            <option value="">All tables</option>
            {(data?.tables ?? ACCESS_TABLES).map((t) => (
              <option key={t} value={t}>
                {ACCESS_TABLE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Notice error={error} notice={notice} />
      {!data && !error && <p className="muted">Loading…</p>}
      {data && rows.length === 0 && <p className="muted">No rules for this table, so nobody can use it. Add one with New rule.</p>}
      {data && rows.length > 0 && (
        <ListTable list="acl-rules" columns={columns} rows={rows} rowKey={(r) => r.id} me={me} rowClassName={(r) => (r.active ? undefined : 'inactive')} />
      )}
    </section>
  )
}
