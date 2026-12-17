import { useState } from 'react'
import { Download } from 'lucide-react'
import { Menu } from './Menu'

const FORMATS = [
  { format: 'csv', label: 'CSV, for spreadsheets' },
  { format: 'xml', label: 'XML' },
  { format: 'json', label: 'JSON' },
] as const

/**
 * Downloads what a list shows as CSV, XML or JSON. `table` is the export's table; `query` the
 * list's filters, so the file holds the rows on screen (every page of them, up to 10,000).
 */
export function ExportButton({ table, query }: { table: string; query?: URLSearchParams }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function download(format: string) {
    setBusy(true)
    setError('')
    const params = new URLSearchParams(query)
    for (const key of ['page', 'pageSize']) params.delete(key)
    for (const [key, value] of [...params]) if (!value) params.delete(key)
    params.set('format', format)
    try {
      const res = await fetch(`/api/export/${table}?${params}`, { credentials: 'same-origin' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(typeof data.message === 'string' ? data.message : 'Could not export this list.')
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? `${table}.${format}`
      const url = URL.createObjectURL(await res.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not export this list.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="export">
      <Menu
        className="button secondary"
        label={
          <>
            <Download size={16} strokeWidth={1.5} aria-hidden="true" />
            {busy ? 'Exporting…' : 'Export'}
          </>
        }
      >
        {(close) =>
          FORMATS.map((f) => (
            <button
              key={f.format}
              type="button"
              role="menuitem"
              className="dash-menu-item"
              disabled={busy}
              onClick={() => {
                close()
                void download(f.format)
              }}
            >
              {f.label}
            </button>
          ))
        }
      </Menu>
      {error && (
        <span className="export-error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}
