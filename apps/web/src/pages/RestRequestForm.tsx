import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { api, ApiError, formatDate } from '../api'
import { ListTable, type Column } from '../ListTable'
import { PairRows } from '../PairRows'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { AUTH_LABEL, BODY_LABEL, hasBody, type RestAuth, type RestCall, type RestMethod, type RestRequestDetail, type RestRequestInput } from '../restRequests'

const BACK = { to: '/rest-requests', label: 'REST requests' }
const NEW: RestRequestInput = { name: '', description: '', url: '', auth: 'none', authName: '', headers: [] }
const SECRET_LABEL: Record<Exclude<RestAuth, 'none'>, string> = { basic: 'Password', bearer: 'Token', header: 'Key' }
const originOf = (url: string) => (URL.canParse(url) ? new URL(url).origin : url)

const CALLS: Column<RestCall>[] = [
  { key: 'when', label: 'Sent', className: 'when', render: (c) => formatDate(c.createdAt), sortValue: (c) => c.id },
  { key: 'method', label: 'Method', render: (c) => c.method },
  { key: 'by', label: 'By', render: (c) => (c.ruleId ? <Link to={`/notification-rules/${c.ruleId}`}>{c.rule}</Link> : (c.by ?? <span className="muted">Someone who left</span>)) },
  { key: 'record', label: 'About', render: (c) => c.record || <span className="muted">Nothing</span> },
  {
    key: 'answer',
    label: 'Answer',
    render: (c) =>
      c.state === 'waiting' || c.state === 'sending' ? (
        <span className="muted">Waiting</span>
      ) : (
        <>
          <span className={c.state === 'failed' ? 'error' : undefined}>{c.status ?? 'None'}</span>
          {c.error && <span className="meta">{c.error}</span>}
        </>
      ),
  },
  { key: 'time', label: 'Time taken', className: 'num', render: (c) => (c.ms === null ? '' : `${c.ms} ms`), sortValue: (c) => c.ms },
]

/** One system's API: where it is, how to sign in, the methods it takes and the latest calls. */
export default function RestRequestForm() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [saved, setSaved] = useState<RestRequestDetail | null>(null)
  const [draft, setDraft] = useState<RestRequestInput>(NEW)
  const [secret, setSecret] = useState('')
  const [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  const { busy, error, run } = useRun(() => {})
  const show = (r: RestRequestDetail) => {
    setSaved(r)
    setSecret('')
    setDraft({ name: r.name, description: r.description, url: r.url, auth: r.auth, authName: r.authName, headers: r.headers })
  }
  useEffect(() => {
    if (!id) return
    api<RestRequestDetail>(`/rest-requests/${id}`)
      .then(show)
      .catch((e) => setFailed(e instanceof ApiError && e.status === 404 ? 'No such REST request.' : 'Could not load the REST request. Reload the page to try again.'))
  }, [id])
  const set = (change: Partial<RestRequestInput>) => {
    setNotice('')
    setDraft((d) => ({ ...d, ...change }))
  }

  if (id && !saved)
    return (
      <section className="narrow-wide">
        <RecordHeader back={BACK} title="REST request" />
        {failed ? <ErrorLine>{failed}</ErrorLine> : <Loading />}
      </section>
    )

  // As the API asks: a key goes only where, and how, it was meant to.
  const keeps = !!saved?.hasSecret && saved.auth === draft.auth && originOf(saved.url) === originOf(draft.url) && (draft.auth !== 'header' || saved.authName === draft.authName)

  function save(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    void run(async () => {
      const body = { ...draft, ...(draft.auth !== 'none' && secret && { secret }) }
      if (saved) {
        show(await api<RestRequestDetail>(`/rest-requests/${saved.id}`, { method: 'PUT', body }))
        return setNotice('Saved.')
      }
      const made = await api<RestRequestDetail>('/rest-requests', { body })
      navigate(`/rest-requests/${made.id}`)
    })
  }
  const remove = () => {
    if (window.confirm(`Delete ${saved!.name}, its methods and the list of calls?`))
      void run(async () => {
        await api(`/rest-requests/${saved!.id}`, { method: 'DELETE' })
        navigate('/rest-requests')
      })
  }

  const methods: Column<RestMethod>[] = [
    { key: 'name', label: 'Name', render: (m) => <Link to={`/rest-requests/${saved?.id}/methods/${m.id}`}>{m.name}</Link> },
    { key: 'method', label: 'HTTP method', render: (m) => m.method },
    { key: 'path', label: 'Path', render: (m) => m.path || <span className="muted">The address itself</span> },
    { key: 'body', label: 'Body', render: (m) => (hasBody(m.method) ? BODY_LABEL[m.bodyType] : <span className="muted">No body</span>) },
    { key: 'words', label: 'Values it needs', render: (m) => m.words.join(', ') || <span className="muted">None</span> },
  ]

  return (
    <section>
      <RecordHeader
        back={BACK}
        title={saved ? saved.name : 'New REST request'}
        meta={saved ? saved.url : 'Start with the system’s address and how to sign in to it. Its HTTP methods come next.'}
        actions={
          saved && (
            <button type="button" className="secondary" disabled={busy} onClick={remove}>
              Delete
            </button>
          )
        }
      />
      {saved && (
        <section className="related-list" aria-labelledby="methods-title">
          <div className="related-list-head">
            <h2 id="methods-title">HTTP methods</h2>
            <span className="related-list-actions">
              <Link className="button small" to={`/rest-requests/${saved.id}/methods/new`}>
                Add a method
              </Link>
            </span>
          </div>
          <ListTable list="rest-methods" columns={methods} rows={saved.methods} rowKey={(m) => m.id} empty="No methods yet. Add one for each call you want to make, such as “Get a user”." />
        </section>
      )}
      <form className="form rest-form" onSubmit={save}>
        {saved && <h2 className="form-title">Address and sign-in</h2>}
        <label>
          Name
          <input required minLength={2} maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Asset register" />
        </label>
        <label>
          Address
          <input type="url" required maxLength={2000} value={draft.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://api.example.com/v2" />
          <span className="hint">Each method adds its path to this. It must start with https:// unless it’s on your own network.</span>
        </label>
        <label>
          Sign-in
          <select value={draft.auth} onChange={(e) => set({ auth: e.target.value as RestAuth, authName: '' })}>
            {(Object.keys(AUTH_LABEL) as RestAuth[]).map((a) => (
              <option key={a} value={a}>
                {AUTH_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
        {(draft.auth === 'basic' || draft.auth === 'header') && (
          <label>
            {draft.auth === 'basic' ? 'User name' : 'Header'}
            <input required maxLength={200} value={draft.authName} onChange={(e) => set({ authName: e.target.value })} placeholder={draft.auth === 'header' ? 'X-Api-Key' : undefined} autoComplete="off" />
          </label>
        )}
        {draft.auth !== 'none' && (
          <label>
            {SECRET_LABEL[draft.auth]}
            <input type="password" required={!keeps} maxLength={8000} value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
            <span className="hint">{keeps ? 'Leave it empty to keep the one there is.' : 'Kept encrypted, and not shown again.'}</span>
          </label>
        )}
        <PairRows legend="Headers sent every time" hint="Not for passwords or keys: use Sign-in for those." rows={draft.headers} addLabel="Add a header" onChange={(headers) => set({ headers })} />
        <label>
          Description
          <textarea rows={2} maxLength={1000} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
        </label>
        <Notice error={error} notice={notice} />
        <div className="actions">
          {!saved && (
            <Link className="button secondary" to="/rest-requests">
              Cancel
            </Link>
          )}
          <button type="submit" disabled={busy}>
            {saved ? 'Save changes' : 'Create REST request'}
          </button>
        </div>
      </form>
      {saved && (
        <section className="related-list" aria-labelledby="calls-title">
          <div className="related-list-head">
            <h2 id="calls-title">Latest calls</h2>
          </div>
          <p className="muted small">What was sent and what came back isn’t kept, only how it went, for 30 days.</p>
          <ListTable list="rest-calls" columns={CALLS} rows={saved.calls} rowKey={(c) => String(c.id)} empty="Nothing sent yet." />
        </section>
      )}
    </section>
  )
}
