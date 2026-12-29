import { Link, Navigate, useParams } from 'react-router'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { kindLabel, stateSummary, TABLE_LIST, useTables, type CustomTable, type TableField } from '../fields'
import { Loading } from '../RecordParts'

/** One table's fields: built in and added, with what each is set to. */
export default function TableFields() {
  const { table = '' } = useParams()
  const { tables } = useTables()
  const info = tables[table as CustomTable]
  if (!Object.keys(tables).length) return <Loading />
  if (!info) return <Navigate to="/tables" replace />

  const yes = (on: boolean) => (on ? 'Yes' : <span className="muted">No</span>)
  const columns: Column<TableField>[] = [
    { key: 'label', label: 'Field', render: (f) => <Link to={`/tables/${table}/fields/${f.key}`}>{f.label}</Link> },
    { key: 'type', label: 'Type', render: kindLabel },
    { key: 'origin', label: 'From', render: (f) => (f.builtIn ? 'Built in' : 'Added') },
    { key: 'active', label: 'Available', render: (f) => (f.fixed || f.core ? 'Always' : yes(f.active)) },
    { key: 'mandatory', label: 'Mandatory', render: (f) => (f.core ? 'Always' : yes(f.mandatory)) },
    { key: 'hidden', label: 'Hidden', render: (f) => yes(f.hidden) },
    { key: 'states', label: 'By state', render: (f) => stateSummary(f) || <span className="muted">{f.fixed ? 'Kept by FlowDesk' : 'Same in every state'}</span> },
    { key: 'key', label: 'Name in the API', render: (f) => <code>{f.key}</code>, default: false },
    { key: 'help', label: 'Help text', render: (f) => <span className="muted">{f.help}</span>, default: false },
  ]

  return (
    <section>
      <RecordHeader
        back={{ to: '/tables', label: 'Tables' }}
        title={info.label}
        meta={
          info.states.length
            ? 'Each field can be off, mandatory or hidden, and say otherwise in any state. Title-like fields are always shown and filled, and FlowDesk keeps others, such as Sys ID, itself.'
            : 'Each field can be off, mandatory or hidden. Title-like fields are always shown and filled, and FlowDesk keeps others, such as Sys ID, itself.'
        }
        actions={
          <Link className="button" to={`/tables/${table}/fields/new`}>
            New column
          </Link>
        }
        related={[{ to: TABLE_LIST[table as CustomTable], label: `All ${info.label.toLowerCase()}` }, { to: '/tables', label: 'Tables' }]}
      />
      <ListTable
        list="table-fields"
        columns={columns}
        rows={info.fields}
        rowKey={(f) => f.key}
        rowClassName={(f) => (f.active ? undefined : 'inactive')}
      />
    </section>
  )
}
