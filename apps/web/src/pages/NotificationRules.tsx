import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, formatDate } from '../api'
import { ListTable, type Column } from '../ListTable'
import { changesRecords, RULE_TABLE_LABEL, type Rule } from '../notificationRules'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'

/** Admin: the rules that change records or tell people when one starts to meet some conditions. */
export default function NotificationRules() {
  const [rules, setRules] = useState<Rule[] | null>(null)
  const { busy, error, setError, run } = useRun(() => {}, 'Could not change the rule. Try again.')
  useEffect(() => {
    api<Rule[]>('/notification-rules')
      .then(setRules)
      .catch(() => setError('Could not load the rules. Reload the page to try again.'))
  }, [setError])
  const turn = (rule: Rule) =>
    void run(async () => {
      const next = await api<Rule>(`/notification-rules/${rule.id}`, { method: 'PATCH', body: { active: !rule.active } })
      setRules((all) => all?.map((r) => (r.id === rule.id ? next : r)) ?? null)
    })
  const columns: Column<Rule>[] = [
    { key: 'name', label: 'Name', render: (r) => <Link to={`/notification-rules/${r.id}`}>{r.name}</Link> },
    { key: 'table', label: 'Watches', render: (r) => RULE_TABLE_LABEL[r.table] },
    { key: 'changes', label: 'Changes the record', render: (r) => (changesRecords(r.actions) ? 'Yes' : <span className="muted">No</span>) },
    { key: 'sends', label: 'Sends a REST request', render: (r) => (r.actions.request ? 'Yes' : <span className="muted">No</span>), default: false },
    { key: 'by', label: 'Tells by', render: (r) => (!Object.values(r.recipients).some((x) => x.length) ? <span className="muted">Nobody</span> : r.byEmail && r.inApp ? 'Email and bell' : r.byEmail ? 'Email' : 'Bell') },
    { key: 'status', label: 'Status', render: (r) => (r.active && r.lastError ? <span className="error">Failing</span> : r.active ? 'On' : <span className="muted">Off</span>) },
    { key: 'last', label: 'Last told someone', render: (r) => (r.lastSentAt ? formatDate(r.lastSentAt) : <span className="muted">Not yet</span>), sortValue: (r) => r.lastSentAt },
    {
      key: 'turn',
      label: 'Turn on or off',
      action: true,
      render: (r) => (
        <button type="button" className="link" disabled={busy} onClick={() => turn(r)} aria-label={`Turn ${r.active ? 'off' : 'on'} ${r.name}`}>
          Turn {r.active ? 'off' : 'on'}
        </button>
      ),
    },
  ]
  return (
    <section>
      <RecordHeader
        title="Automation rules"
        meta="When a record starts to meet conditions you choose, change it, tell people, or both. Rules are checked every minute."
        actions={
          <Link className="button" to="/notification-rules/new">
            New rule
          </Link>
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {!rules && !error && <Loading />}
      {rules && <ListTable list="notification-rules" columns={columns} rows={rules} rowKey={(r) => r.id} rowClassName={(r) => (r.active ? undefined : 'inactive')} empty="No rules yet. Make one to send every printer incident to the right group, or tell a manager about each P1." />}
    </section>
  )
}
