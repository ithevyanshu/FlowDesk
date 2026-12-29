import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { mailboxState, OUTCOME_LABEL, type SupportMailbox } from '../supportMailbox'
import { ListTable, type Column } from '../ListTable'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

const COLUMNS: Column<SupportMailbox['emails'][number]>[] = [
  { key: 'received', label: 'Received', className: 'when', render: (e) => when(e.receivedAt), sortValue: (e) => e.receivedAt },
  { key: 'from', label: 'From', render: (e) => e.from || 'Unknown' },
  { key: 'subject', label: 'Subject', render: (e) => e.subject || 'No subject' },
  {
    key: 'became',
    label: 'Became',
    render: (e) => (
      <>
        {OUTCOME_LABEL[e.outcome]}
        {e.ticket && (
          <>
            {e.outcome === 'comment' ? ' on ' : ' '}
            <Link to={`/tickets/${e.ticket.number}`}>{e.ticket.number}</Link>
          </>
        )}
        {e.note && <span className="muted small"> {e.note}</span>}
      </>
    ),
  },
]

/** Whether the support mailbox is being read, and what became of the last 50 emails. Admins only. */
export default function SupportMailboxPage() {
  const [state, setState] = useState<SupportMailbox | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(
    () =>
      api<SupportMailbox>('/inbound-mail')
        .then(setState)
        .catch(() => setFailed(true)),
    [],
  )
  const { busy, error, run } = useRun(() => undefined, 'Could not check the mailbox')

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 30_000)
    return () => clearInterval(timer)
  }, [load])

  if (!state) return failed ? <ErrorLine>Could not load the mailbox</ErrorLine> : <Loading />
  const box = state.mailbox
  return (
    <section>
      <RecordHeader
        title="Support mailbox"
        meta={box ? `${box.address}: ${mailboxState(state).toLowerCase()}` : mailboxState(state)}
        actions={
          <>
            <Link className="button secondary" to="/organisation">
              Settings
            </Link>
            {box?.enabled && (
              <button type="button" disabled={busy} onClick={() => void run(async () => setState(await api<SupportMailbox>('/inbound-mail/check', { method: 'POST' })))}>
                {busy ? 'Checking…' : 'Check now'}
              </button>
            )}
          </>
        }
      />
      <Notice error={error || (box?.enabled && box.lastError) || ''} notice="" />
      {!box && (
        <p>
          Connect your support address and emails to it become tickets. <Link to="/organisation">Set it up on the Workspace page</Link>
        </p>
      )}
      {box && (
        <p className="muted small">
          Last checked {when(box.lastPollAt)}
          {box.lastError && `, last worked ${when(box.lastOkAt)}`}. The last 50 emails are kept here.
        </p>
      )}
      {(box || state.emails.length > 0) && (
        <ListTable
          list="support-emails"
          caption="The last 50 emails"
          columns={COLUMNS}
          rows={state.emails}
          rowKey={(e) => e.id}
          empty={`No email yet. Send one to ${box?.address ?? 'your support address'} to try it.`}
        />
      )}
    </section>
  )
}
