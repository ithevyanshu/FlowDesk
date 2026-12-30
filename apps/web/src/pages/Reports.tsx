import { useEffect, useState } from 'react'
import { api, formatDate } from '../api'
import { ListTable, type Column } from '../ListTable'
import { Link } from '../nav/Link'
import { RULE_TABLE_LABEL } from '../notificationRules'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'
import type { SavedReport } from '../savedReports'

const COLUMNS: Column<SavedReport>[] = [
  { key: 'name', label: 'Name', render: (r) => <Link to={`/reports/${r.id}`}>{r.name}</Link> },
  { key: 'about', label: 'About', render: (r) => RULE_TABLE_LABEL[r.definition.table] },
  { key: 'owner', label: 'Made by', render: (r) => (r.mine ? 'You' : r.owner) },
  { key: 'shared', label: 'Seen by', render: (r) => (r.shared ? 'Everyone on the desk' : 'Only its people') },
  { key: 'next', label: 'Next email', className: 'when', render: (r) => (r.lastError ? <span className="error">Not sent</span> : r.nextRunAt ? formatDate(r.nextRunAt) : <span className="muted">None</span>), sortValue: (r) => r.nextRunAt },
]

/** Reports people made: theirs, the shared ones, and those they're sent. */
export default function Reports() {
  const [reports, setReports] = useState<SavedReport[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<SavedReport[]>('/saved-reports')
      .then(setReports)
      .catch(() => setError('Could not load the reports. Reload the page to try again.'))
  }, [])
  return (
    <section>
      <RecordHeader
        title="Reports"
        meta="Choose the records, how to show them, and who gets them by email. Everyone sees only what they can open."
        actions={
          <Link className="button" to="/reports/new">
            New report
          </Link>
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {!reports && !error && <Loading />}
      {reports && <ListTable list="saved-reports" columns={COLUMNS} rows={reports} rowKey={(r) => r.id} empty="No reports yet. Make one, such as open incidents by group." />}
    </section>
  )
}
