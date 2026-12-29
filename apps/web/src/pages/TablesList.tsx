import { Link } from 'react-router'
import { ListTable, type Column } from '../ListTable'
import { RecordHeader } from '../Record'
import { fieldState, isShaped, useTables, type CustomTable, type TableInfo } from '../fields'
import { Loading } from '../RecordParts'

interface Row extends TableInfo {
  table: CustomTable
}

/** Every table admins can shape, with how much they shaped it. */
export default function TablesList() {
  const { tables } = useTables()
  const rows: Row[] = Object.entries(tables).map(([table, info]) => ({ table: table as CustomTable, ...info! }))

  const columns: Column<Row>[] = [
    { key: 'name', label: 'Table', render: (t) => <Link to={`/tables/${t.table}`}>{t.label}</Link> },
    { key: 'fields', label: 'Fields', render: (t) => t.fields.length, sortValue: (t) => t.fields.length, className: 'num' },
    { key: 'columns', label: 'Added columns', render: (t) => t.fields.filter((f) => !f.builtIn && f.active).length || <span className="muted">None</span>, className: 'num' },
    {
      key: 'mandatory',
      label: 'Mandatory fields',
      render: (t) =>
        t.fields
          .filter((f) => !f.core && fieldState(f).mandatory)
          .map((f) => f.label)
          .join(', ') || <span className="muted">None</span>,
    },
    { key: 'rules', label: 'Fields with rules', render: (t) => t.fields.filter(isShaped).length || <span className="muted">None</span>, className: 'num' },
    { key: 'states', label: 'States', render: (t) => (t.states.length ? t.states.length : <span className="muted">None</span>), className: 'num', default: false },
  ]

  return (
    <section>
      <RecordHeader
        title="Tables"
        meta="Add columns to any table, and say which fields are available, mandatory or hidden, for every record or only in some states."
        related={[{ to: '/acl', label: 'Access control' }]}
      />
      {!rows.length ? <Loading /> : <ListTable list="tables" columns={columns} rows={rows} rowKey={(t) => t.table} />}
    </section>
  )
}
