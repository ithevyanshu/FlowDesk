import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { mailboxState, OUTCOME_LABEL, type SupportMailbox } from '../supportMailbox'
import { ListTable, type Column } from '../ListTable'

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

const columns = (act: (id: string, what: 'release' | 'discard') => void, busy: boolean): Column<SupportMailbox['emails'][number]>[] => [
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
        {e.outcome === 'held' && (
          <span className="held-actions">
            <button type="button" className="link-button" disabled={busy} onClick={() => act(e.id, 'release')}>
              Let it in
            </button>
            <button type="button" className="link-button" disabled={busy} onClick={() => act(e.id, 'discard')}>
              Discard
            </button>
          </span>
        )}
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

  function act(id: string, what: 'release' | 'discard') {
    const email = state?.emails.find((e) => e.id === id)
    if (what === 'release' && !confirm(`Nothing proves that ${email?.from} wrote this. Let it in only if you know they did: FlowDesk then acts on it as them.`)) return
    void run(async () => setState(await api<SupportMailbox>(`/inbound-mail/emails/${id}/${what}`, { method: 'POST' })))
  }

  if (!state) return failed ? <ErrorLine>Could not load the mailbox</ErrorLine> : <Loading />
  const box = state.mailbox
  const held = state.emails.filter((e) => e.outcome === 'held').length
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
      {box && box.senderCheck === 'verified' && !box.authServer && (
        <p className="callout">
          Every email is held until you name the mail server whose sender checks to trust. <Link to="/organisation">Name it in the settings</Link>
          {held > 0 && '. The note on a held email says which server checked it.'}
        </p>
      )}
      {box && held > 0 && box.authServer && (
        <p className="callout">
          {held === 1 ? 'One email is' : `${held} emails are`} held: nothing proves who sent {held === 1 ? 'it' : 'them'}. Let in the ones you know are real.
        </p>
      )}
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
          columns={columns(act, busy)}
          rows={state.emails}
          rowKey={(e) => e.id}
          empty={`No email yet. Send one to ${box?.address ?? 'your support address'} to try it.`}
        />
      )}
    </section>
  )
}
