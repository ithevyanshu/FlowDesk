import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError, formatDate } from '../api'
import { Notice, RecordHeader } from '../Record'
import { Loading } from '../RecordParts'

interface Token {
  id: string
  name: string
  access: 'read' | 'write'
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
}

/**
 * Connect Claude, ChatGPT, Gemini or any MCP client to FlowDesk: each person makes their own
 * tokens, and an assistant using one can do what that person can, nothing more.
 */
export default function AccessTokens() {
  const [data, setData] = useState<{ mcpUrl: string; tokens: Token[] } | null>(null)
  const [made, setMade] = useState<{ name: string; token: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')

  const load = () =>
    api<{ mcpUrl: string; tokens: Token[] }>('/tokens')
      .then(setData)
      .catch(() => setError('Could not load your tokens'))
  useEffect(() => void load(), [])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const values = new FormData(form)
    const days = String(values.get('expires'))
    setBusy(true)
    setError('')
    try {
      const res = await api<{ name: string; token: string }>('/tokens', {
        body: { name: String(values.get('name')).trim(), access: values.get('access'), expiresInDays: days === 'never' ? null : Number(days) },
      })
      setMade(res)
      form.reset()
      await load()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not make the token')
    } finally {
      setBusy(false)
    }
  }

  async function revoke(token: Token) {
    if (!confirm(`Revoke “${token.name}”? Assistants using it lose access at once.`)) return
    try {
      await api(`/tokens/${encodeURIComponent(token.id)}`, { method: 'DELETE' })
      await load()
    } catch {
      setError('Could not revoke the token')
    }
  }

  function copy(text: string, what: string) {
    void navigator.clipboard?.writeText(text).then(() => setCopied(what))
  }

  const url = data?.mcpUrl ?? ''
  return (
    <section className="narrow">
      <RecordHeader title="Connect an AI assistant" />
      <p className="muted">
        Let Claude, ChatGPT, Gemini or any assistant that speaks MCP look up help articles and your tickets, and raise or update tickets for you. It acts as you, with
        exactly your access.
      </p>

      <h2>1. Make a token</h2>
      <form className="form" onSubmit={create}>
        <label>
          Name
          <input name="name" required minLength={2} maxLength={60} placeholder="Claude on my laptop" />
        </label>
        <label>
          What it may do
          <select name="access" defaultValue="read">
            <option value="read">Look things up only</option>
            <option value="write">Also raise, reply to and move tickets</option>
          </select>
        </label>
        <label>
          Expires
          <select name="expires" defaultValue="90">
            <option value="7">In 7 days</option>
            <option value="30">In 30 days</option>
            <option value="90">In 90 days</option>
            <option value="365">In a year</option>
            <option value="never">Never (until revoked)</option>
          </select>
        </label>
        <Notice error={error} />
        <div className="actions">
          <button type="submit" disabled={busy}>
            {busy ? 'Making…' : 'Make token'}
          </button>
        </div>
      </form>

      {made && (
        <div className="callout ok token-made" role="status">
          <p>
            <strong>{made.name}</strong>: copy it now. It won’t be shown again.
          </p>
          <code className="token-value">{made.token}</code>
          <button type="button" className="secondary" onClick={() => copy(made.token, 'token')}>
            {copied === 'token' ? 'Copied' : 'Copy token'}
          </button>
        </div>
      )}

      <h2>2. Add FlowDesk to your assistant</h2>
      <p>
        Server address: <code>{url}</code>{' '}
        <button type="button" className="link-button" onClick={() => copy(url, 'url')}>
          {copied === 'url' ? 'Copied' : 'Copy'}
        </button>
      </p>
      <dl className="connect-steps">
        <dt>Claude Code</dt>
        <dd>
          <code>{`claude mcp add flowdesk --transport http ${url} --header "Authorization: Bearer <token>"`}</code>
        </dd>
        <dt>Claude Desktop, ChatGPT, Gemini and others</dt>
        <dd>
          Add a custom connector or MCP server with the address above, type <em>Streamable HTTP</em>, and the header <code>Authorization: Bearer &lt;token&gt;</code>. The
          server must be reachable from where the assistant runs: a hosted assistant can’t reach a server on your office network.
        </dd>
      </dl>

      <h2>Your tokens</h2>
      {!data ? (
        <Loading />
      ) : data.tokens.length === 0 ? (
        <p className="empty">None yet.</p>
      ) : (
        <ul className="token-list">
          {data.tokens.map((t) => (
            <li key={t.id}>
              <span>
                <strong>{t.name}</strong>
                <span className="muted small">
                  {' '}
                  {t.access === 'write' ? 'Can change tickets' : 'Look up only'}. Made {formatDate(t.createdAt)}.{' '}
                  {t.lastUsedAt ? `Last used ${formatDate(t.lastUsedAt)}.` : 'Not used yet.'} {t.expiresAt ? `Expires ${formatDate(t.expiresAt)}.` : 'No expiry.'}
                </span>
              </span>
              <button type="button" className="secondary" onClick={() => void revoke(t)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
