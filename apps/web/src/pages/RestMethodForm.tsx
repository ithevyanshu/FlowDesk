import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { api, ApiError } from '../api'
import { PairRows } from '../PairRows'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { BODY_LABEL, hasBody, HTTP_METHODS, type HttpMethod, type RestBody, type RestMethod, type RestMethodInput, type RestRequestDetail, type RestResult } from '../restRequests'

const NEW: RestMethodInput = { name: '', method: 'GET', path: '', query: [], headers: [], bodyType: 'none', body: '' }
const inputOf = ({ name, method, path, query, headers, bodyType, body }: RestMethod): RestMethodInput => ({ name, method, path, query, headers, bodyType, body })

/** One call to a system: what it sends, and a place to send it and read the answer. */
export default function RestMethodForm() {
  const { id = '', method: methodId } = useParams()
  const navigate = useNavigate()
  const [request, setRequest] = useState<RestRequestDetail | null>(null)
  const [saved, setSaved] = useState<RestMethod | null>(null)
  const [draft, setDraft] = useState<RestMethodInput>(NEW)
  const [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  const { busy, error, run } = useRun(() => {})
  const show = (m: RestMethod) => {
    setSaved(m)
    setDraft(inputOf(m))
  }
  useEffect(() => {
    api<RestRequestDetail>(`/rest-requests/${id}`)
      .then((r) => {
        const found = r.methods.find((m) => m.id === methodId)
        if (methodId && !found) return setFailed('No such method.')
        setRequest(r)
        if (found) show(found)
      })
      .catch((e) => setFailed(e instanceof ApiError && e.status === 404 ? 'No such REST request.' : 'Could not load the method. Reload the page to try again.'))
  }, [id, methodId])
  const back = { to: `/rest-requests/${id}`, label: request?.name ?? 'REST request' }
  const changed = !!saved && JSON.stringify(draft) !== JSON.stringify(inputOf(saved))
  const set = (change: Partial<RestMethodInput>) => {
    setNotice('')
    setDraft((d) => ({ ...d, ...change }))
  }

  if (!request)
    return (
      <section className="narrow-wide">
        <RecordHeader back={back} title="HTTP method" />
        {failed ? <ErrorLine>{failed}</ErrorLine> : <Loading />}
      </section>
    )

  function save(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    void run(async () => {
      if (saved) {
        show(await api<RestMethod>(`/rest-requests/${id}/methods/${saved.id}`, { method: 'PUT', body: draft }))
        return setNotice('Saved.')
      }
      const made = await api<RestMethod>(`/rest-requests/${id}/methods`, { body: draft })
      navigate(`/rest-requests/${id}/methods/${made.id}`)
    })
  }
  const remove = () => {
    if (window.confirm(`Delete the method ${saved!.name}?`))
      void run(async () => {
        await api(`/rest-requests/${id}/methods/${saved!.id}`, { method: 'DELETE' })
        navigate(`/rest-requests/${id}`)
      })
  }

  return (
    <section>
      <RecordHeader
        back={back}
        title={saved ? saved.name : 'New HTTP method'}
        meta="Write {{word}} wherever a value changes from call to call. You fill it in when you send, and a rule can fill it from the record."
        actions={
          saved && (
            <button type="button" className="secondary" disabled={busy} onClick={remove}>
              Delete
            </button>
          )
        }
      />
      <div className="rest-method">
        <form className="form" onSubmit={save}>
          <label>
            Name
            <input required minLength={2} maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Get a user" />
          </label>
          <div className="rest-line">
            <label>
              HTTP method
              <select value={draft.method} onChange={(e) => set({ method: e.target.value as HttpMethod })}>
                {HTTP_METHODS.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              Path
              <input maxLength={2000} value={draft.path} onChange={(e) => set({ path: e.target.value })} placeholder="/users/{{id}}" autoComplete="off" spellCheck={false} />
            </label>
          </div>
          <p className="hint">Added to {request.url}</p>
          <PairRows legend="Query values" rows={draft.query} addLabel="Add a query value" onChange={(query) => set({ query })} />
          <PairRows legend="Headers" rows={draft.headers} addLabel="Add a header" onChange={(headers) => set({ headers })} />
          {hasBody(draft.method) && (
            <>
              <label>
                Body
                <select value={draft.bodyType} onChange={(e) => set({ bodyType: e.target.value as RestBody })}>
                  {(Object.keys(BODY_LABEL) as RestBody[]).map((b) => (
                    <option key={b} value={b}>
                      {BODY_LABEL[b]}
                    </option>
                  ))}
                </select>
              </label>
              {draft.bodyType !== 'none' && (
                <label>
                  What it sends
                  <textarea
                    className="code"
                    rows={8}
                    maxLength={50_000}
                    value={draft.body}
                    onChange={(e) => set({ body: e.target.value })}
                    spellCheck={false}
                    placeholder={draft.bodyType === 'json' ? '{\n  "title": "{{title}}"\n}' : draft.bodyType === 'form' ? 'title={{title}}&team=IT' : undefined}
                  />
                  {draft.bodyType === 'json' && <span className="hint">Put quotes around a {'{{word}}'} that holds text.</span>}
                </label>
              )}
            </>
          )}
          <Notice error={error} notice={notice} />
          <div className="actions">
            <button type="submit" disabled={busy}>
              {saved ? 'Save changes' : 'Create method'}
            </button>
          </div>
        </form>
        {saved && <TryIt key={saved.id} path={`/rest-requests/${id}/methods/${saved.id}/send`} words={saved.words} changed={changed} />}
      </div>
    </section>
  )
}

function TryIt({ path, words, changed }: { path: string; words: string[]; changed: boolean }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [result, setResult] = useState<RestResult | null>(null)
  const { busy, error, run } = useRun(() => {})
  function send(event: FormEvent) {
    event.preventDefault()
    void run(async () => setResult(await api<RestResult>(path, { body: { values: Object.fromEntries(words.map((w) => [w, values[w] ?? ''])) } })))
  }
  return (
    <section className="panel rest-try" aria-labelledby="try-title">
      <h2 id="try-title">Send it</h2>
      <form className="stack" onSubmit={send}>
        {words.map((w) => (
          <label key={w}>
            {w}
            <input maxLength={10_000} value={values[w] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [w]: e.target.value }))} autoComplete="off" />
          </label>
        ))}
        <p className="hint">{changed ? 'Save your changes first: what’s saved is what’s sent.' : 'This makes the call for real.'}</p>
        <div>
          <button type="submit" disabled={busy || changed}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
      </form>
      <ErrorLine>{error}</ErrorLine>
      <div aria-live="polite">{result && <Answer result={result} />}</div>
    </section>
  )
}

function Answer({ result }: { result: RestResult }) {
  const body = result.ok ? result.answer.body : null
  const text = useMemo(() => {
    if (!body) return body
    try {
      return JSON.stringify(JSON.parse(body), null, 2)
    } catch {
      return body
    }
  }, [body])
  return (
    <div className="rest-answer">
      <h3>
        {result.ok ? (
          <>
            <span className={result.answer.status >= 400 ? 'error' : undefined}>
              {result.answer.status} {result.answer.statusText}
            </span>
            <span className="muted small"> {result.answer.ms} ms</span>
          </>
        ) : (
          'No answer'
        )}
      </h3>
      {result.sent && (
        <p className="small rest-sent">
          {result.sent.method} {result.sent.url}
        </p>
      )}
      {!result.ok && <ErrorLine>{result.error}</ErrorLine>}
      {result.ok && (
        <>
          {text === null ? <p className="muted small">The answer isn’t text, so it isn’t shown.</p> : text === '' ? <p className="muted small">The answer has no body.</p> : <pre tabIndex={0}>{text}</pre>}
          {result.answer.cut && <p className="muted small">It’s longer than this. Only the first 512 KB is read.</p>}
          <details>
            <summary>Headers of the answer ({result.answer.headers.length})</summary>
            <dl className="rest-headers">
              {result.answer.headers.map((h) => (
                <div key={h.name}>
                  <dt>{h.name}</dt>
                  <dd>{h.value}</dd>
                </div>
              ))}
            </dl>
          </details>
        </>
      )}
    </div>
  )
}
