import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api'
import { Notice, RecordHeader } from '../Record'
import { useRun } from '../RecordParts'
import { mailboxState, OUTCOME_LABEL, type SupportMailbox } from '../supportMailbox'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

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

  if (!state) return failed ? <p className="error">Could not load the mailbox</p> : <p className="muted">Loading…</p>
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
          {box.lastError && `, last worked ${when(box.lastOkAt)}`}
        </p>
      )}
      {(box || state.emails.length > 0) && (
        <div className="table-scroll">
          <table className="tickets admin support-mailbox">
            <caption className="muted small">The last 50 emails</caption>
            <thead>
              <tr>
                <th scope="col">Received</th>
                <th scope="col">From</th>
                <th scope="col">Subject</th>
                <th scope="col">Became</th>
              </tr>
            </thead>
            <tbody>
              {state.emails.map((e) => (
                <tr key={e.id}>
                  <td>{when(e.receivedAt)}</td>
                  <td>{e.from || 'Unknown'}</td>
                  <td>{e.subject || 'No subject'}</td>
                  <td>
                    {OUTCOME_LABEL[e.outcome]}
                    {e.ticket && (
                      <>
                        {e.outcome === 'comment' ? ' on ' : ' '}
                        <Link to={`/tickets/${e.ticket.number}`}>{e.ticket.number}</Link>
                      </>
                    )}
                    {e.note && <span className="muted small"> {e.note}</span>}
                  </td>
                </tr>
              ))}
              {!state.emails.length && (
                <tr>
                  <td colSpan={4} className="muted">
                    No email yet. Send one to {box?.address} to try it.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
