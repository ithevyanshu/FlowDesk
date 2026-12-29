import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, formatDate } from '../api'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'
import { ListTable, type Column } from '../ListTable'

type Level = 'fatal' | 'error' | 'warn' | 'log' | 'debug' | 'verbose'
interface LogEntry {
  id: number
  at: string
  level: Level
  context: string
  message: string
  stack: string | null
  workspace: string | null
}
interface LogPage {
  scope: 'workspace' | 'instance'
  stored: Level[]
  keepDays: number
  entries: LogEntry[]
  next: number | null
}

const LEVEL_LABEL: Record<Level, string> = { fatal: 'Fatal', error: 'Error', warn: 'Warning', log: 'Info', debug: 'Debug', verbose: 'Verbose' }
const FILTERS: { value: '' | Level; label: string }[] = [
  { value: '', label: 'Everything stored' },
  { value: 'warn', label: 'Warnings and errors' },
  { value: 'error', label: 'Errors only' },
]

const COLUMNS: Column<LogEntry>[] = [
  { key: 'when', label: 'When', className: 'when', render: (e) => formatDate(e.at), sortValue: (e) => e.at },
  { key: 'level', label: 'Level', render: (e) => <span className="log-level">{LEVEL_LABEL[e.level]}</span> },
  { key: 'source', label: 'Source', render: (e) => e.context || <span className="muted">Not named</span> },
  {
    key: 'message',
    label: 'Message',
    className: 'log-message',
    text: (e) => e.message,
    render: (e) =>
      e.stack ? (
        <details>
          <summary>{e.message}</summary>
          <pre>{e.stack}</pre>
        </details>
      ) : (
        e.message
      ),
  },
]
const WORKSPACE: Column<LogEntry> = { key: 'workspace', label: 'Workspace', render: (e) => e.workspace ?? <span className="muted">Server</span> }

/** What the server logged: warnings and errors, newest first, for finding what went wrong. */
export default function SystemLogs() {
  const [level, setLevel] = useState<'' | Level>('')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState<LogPage | null>(null)
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  const fetchPage = useCallback(
    (before?: number) => {
      const params = new URLSearchParams()
      if (level) params.set('level', level)
      if (query) params.set('q', query)
      if (before) params.set('before', String(before))
      return api<LogPage>(`/system-logs?${params.toString()}`)
    },
    [level, query],
  )

  useEffect(() => {
    let live = true
    fetchPage()
      .then((p) => {
        if (!live) return
        setPage(p)
        setEntries(p.entries)
        setError('')
      })
      .catch((e: unknown) => live && setError(e instanceof ApiError ? e.message : 'Could not load the logs.'))
    return () => {
      live = false
    }
  }, [fetchPage])

  async function older() {
    if (!page?.next) return
    setLoading(true)
    try {
      const p = await fetchPage(page.next)
      setPage(p)
      setEntries((e) => [...e, ...p.entries])
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load older entries.')
    } finally {
      setLoading(false)
    }
  }

  const instance = page?.scope === 'instance'

  return (
    <section>
      <RecordHeader
        title="System logs"
        meta={
          page
            ? `${instance ? 'Everything the server logged, every workspace included' : 'What the server logged while working for this workspace'}: ${page.stored.map((l) => LEVEL_LABEL[l].toLowerCase()).join(', ')}, kept ${page.keepDays} days.`
            : 'What the server logged.'
        }
      />

      <form
        className="log-filters"
        onSubmit={(e) => {
          e.preventDefault()
          setQuery(search.trim())
        }}
      >
        <label>
          Show
          <select value={level} onChange={(e) => setLevel(e.target.value as '' | Level)}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Message or source
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Such as SMTP or SlaJobs" />
        </label>
        <button type="submit">Search</button>
      </form>

      <ErrorLine>{error}</ErrorLine>

      {!page && !error && <Loading />}
      {page && (
        <ListTable
          list={instance ? 'system-logs-server' : 'system-logs'}
          columns={instance ? [...COLUMNS, WORKSPACE] : COLUMNS}
          rows={entries}
          rowKey={(e) => String(e.id)}
          rowClassName={(e) => `log-${e.level}`}
          empty={query || level ? 'Nothing logged matches' : 'Nothing logged yet'}
        />
      )}

      {page?.next && (
        <div className="actions">
          <button type="button" disabled={loading} onClick={older}>
            {loading ? 'Loading…' : 'Show older entries'}
          </button>
        </div>
      )}
    </section>
  )
}
