import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { RULE_TABLE_LABEL, type RuleTable } from '../notificationRules'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import type { WebhookDetail, WebhookEvent } from '../webhooks'

const BACK = { to: '/webhooks', label: 'Webhooks' }
const STATE = { waiting: 'Waiting', sent: 'Sent', failed: 'Not taken' }
interface Draft {
  name: string
  url: string
  tables: RuleTable[]
  events: WebhookEvent[]
  active: boolean
}
const NEW: Draft = { name: '', url: '', tables: ['incidents'], events: ['created', 'updated'], active: true }
const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

/** One webhook: where it sends, about what, and how the last messages went. */
export default function WebhookForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [hook, setHook] = useState<WebhookDetail | null>(null)
  const [draft, setDraft] = useState<Draft>(NEW)
  const [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  /** Shown once, just after it's made. */
  const [secret, setSecret] = useState('')
  const { busy, error, run } = useRun(() => {})
  const show = (h: WebhookDetail) => {
    setHook(h)
    setDraft({ name: h.name, url: h.url, tables: h.tables, events: h.events, active: h.active })
  }
  useEffect(() => {
    if (!id) return
    api<WebhookDetail>(`/webhooks/${id}`)
      .then(show)
      .catch((e) => setFailed(e instanceof ApiError && e.status === 404 ? 'No such webhook.' : 'Could not load the webhook. Reload the page to try again.'))
  }, [id])
  const set = (change: Partial<Draft>) => {
    setNotice('')
    setDraft((d) => ({ ...d, ...change }))
  }

  if (id && !hook)
    return (
      <section className="narrow-wide">
        <RecordHeader back={BACK} title="Webhook" />
        {failed ? <ErrorLine>{failed}</ErrorLine> : <Loading />}
      </section>
    )

  function save(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    void run(async () => {
      if (hook) {
        show(await api<WebhookDetail>(`/webhooks/${hook.id}`, { method: 'PUT', body: draft }))
        return setNotice('Saved.')
      }
      const made = await api<WebhookDetail & { secret: string }>('/webhooks', { body: draft })
      show(made)
      setSecret(made.secret)
    })
  }
  const test = () => {
    setNotice('')
    void run(async () => {
      const result = await api<{ ok: true } | { ok: false; error: string }>(`/webhooks/${hook!.id}/test`, { method: 'POST' })
      if (!result.ok) throw new ApiError(400, `The test didn’t get through. ${result.error}`)
      setNotice('The test got through.')
    })
  }
  const renew = () => {
    if (window.confirm('Make a new secret? The old one stops working at once, so the receiver refuses messages until it has the new one.'))
      void run(async () => setSecret((await api<{ secret: string }>(`/webhooks/${hook!.id}/secret`, { method: 'POST' })).secret))
  }
  const remove = () => {
    if (window.confirm(`Delete the webhook ${hook!.name}? Messages still waiting aren’t sent.`))
      void run(async () => {
        await api(`/webhooks/${hook!.id}`, { method: 'DELETE' })
        navigate('/webhooks')
      })
  }

  return (
    <section className="rule-form">
      <RecordHeader
        back={BACK}
        title={hook ? hook.name : 'New webhook'}
        meta="FlowDesk posts JSON to the address when a record is added or changed."
        actions={
          hook && (
            <>
              <button type="button" className="secondary" disabled={busy} onClick={test}>
                Send a test
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={renew}>
                New secret
              </button>
              <button type="button" className="secondary" disabled={busy} onClick={remove}>
                Delete
              </button>
            </>
          )
        }
      />
      {secret && (
        <div className="clone-report" role="status">
          <p>Give the receiver this secret. It’s shown only now.</p>
          <p>
            <code className="pull-key">{secret}</code>
          </p>
          <button type="button" className="secondary small" onClick={() => setSecret('')}>
            I’ve copied it
          </button>
        </div>
      )}
      {hook?.lastError && <ErrorLine>{`${hook.active ? 'The last message didn’t get through' : 'Switched off'}: ${hook.lastError.replace(/\.$/, '')}.${hook.active && hook.retryAt ? ` Next try ${formatDate(hook.retryAt)}.` : ''}`}</ErrorLine>}
      <div className="record-grid">
        <form className="form" onSubmit={save}>
          <label>
            Name
            <input required minLength={2} maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Incidents to the wallboard" />
          </label>
          <label>
            Address
            <input type="url" required maxLength={2000} value={draft.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://hooks.example.com/flowdesk" />
            <span className="hint">It must start with https:// unless it’s on your own network.</span>
          </label>
          <fieldset>
            <legend>About</legend>
            <p className="hint">Messages hold the record’s title and what changed, so send them only to systems that may see that.</p>
            <div className="check-grid">
              {(Object.keys(RULE_TABLE_LABEL) as RuleTable[]).map((t) => (
                <label key={t} className="check">
                  <input type="checkbox" checked={draft.tables.includes(t)} onChange={() => set({ tables: toggle(draft.tables, t) })} />
                  {RULE_TABLE_LABEL[t]}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>When one is</legend>
            <div className="check-grid">
              <label className="check">
                <input type="checkbox" checked={draft.events.includes('created')} onChange={() => set({ events: toggle(draft.events, 'created') })} />
                Added
              </label>
              <label className="check">
                <input type="checkbox" checked={draft.events.includes('updated')} onChange={() => set({ events: toggle(draft.events, 'updated') })} />
                Changed
              </label>
            </div>
          </fieldset>
          <label className="check">
            <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
            On
          </label>
          <Notice error={error} notice={notice} />
          <div className="actions">
            <button type="submit" disabled={busy || !draft.tables.length || !draft.events.length}>
              {hook ? 'Save changes' : 'Create webhook'}
            </button>
          </div>
        </form>
        {hook && (
          <aside className="record-side">
            <article className="panel">
              <h2>Latest messages</h2>
              {hook.waiting > 0 && <p className="small">{hook.waiting} waiting to be sent</p>}
              {hook.deliveries.length === 0 ? (
                <p className="muted small">None yet.</p>
              ) : (
                <ul className="rule-sent">
                  {hook.deliveries.map((d) => (
                    <li key={d.id}>
                      {RULE_TABLE_LABEL[d.table]}, {d.event === 'created' ? 'added' : 'changed'}
                      <span className="muted small">
                        {STATE[d.state]}, {formatDate(d.createdAt)}
                      </span>
                      {d.error && <span className="small error">{d.error}</span>}
                      {d.state === 'failed' && (
                        <span>
                          <button type="button" className="link small" disabled={busy} onClick={() => void run(async () => show(await api<WebhookDetail>(`/webhooks/${hook.id}/deliveries/${d.id}/again`, { method: 'POST' })))}>
                            Send again
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </article>
          </aside>
        )}
      </div>
    </section>
  )
}
