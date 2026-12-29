import { useState } from 'react'
import { api } from '../../api'
import { ErrorLine, useRun } from '../../RecordParts'

interface Result {
  ok: boolean
  added: number
  problems: { line: number; name?: string; message: string }[]
}

/** A CSV file checked first, then brought in all or none. */
export function CsvImport({ path, columns, template, about, noun, extra, onDone }: { path: string; columns: string[]; template: string; about: string; noun: [string, string]; extra?: object; onDone?: () => void }) {
  const [csv, setCsv] = useState('')
  const [checked, setChecked] = useState<Result | null>(null)
  const [done, setDone] = useState(0)
  const { busy, error, setError, run } = useRun(() => {}, 'Could not read the file')
  const many = (n: number) => `${n} ${noun[n === 1 ? 0 : 1]}`
  const send = (dryRun: boolean) =>
    run(async () => {
      const result = await api<Result>(path, { body: { csv, dryRun, ...extra } })
      if (dryRun || !result.ok) return setChecked(result)
      setDone(result.added)
      setChecked(null)
      setCsv('')
      onDone?.()
    })
  function download() {
    const url = URL.createObjectURL(new Blob([`${columns.join(',')}\n`], { type: 'text/csv' }))
    Object.assign(document.createElement('a'), { href: url, download: template }).click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="import csv-import">
      <p className="muted small">
        {about}{' '}
        <button type="button" className="link" onClick={download}>
          Download a template
        </button>
      </p>
      <label>
        CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          onClick={(e) => (e.currentTarget.value = '')}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            setChecked(null)
            setDone(0)
            setError(file && file.size > 90_000 ? 'That file is too big for one go. Split it in two.' : '')
            setCsv(file && file.size <= 90_000 ? await file.text() : '')
          }}
        />
      </label>
      <ErrorLine>{error}</ErrorLine>
      {checked && !checked.ok && (
        <div role="alert" className="import-problems">
          <p>Nothing was added. Fix these lines and choose the file again:</p>
          <ul>
            {checked.problems.map((p) => (
              <li key={`${p.line}-${p.message}`}>
                Line {p.line}
                {p.name ? ` (${p.name})` : ''}: {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {done > 0 && (
        <p role="status" className="notice">
          Added {many(done)}.
        </p>
      )}
      <div>
        {checked?.ok && checked.added > 0 ? (
          <button type="button" disabled={busy} onClick={() => void send(false)}>
            {busy ? 'Adding…' : `Add ${many(checked.added)}`}
          </button>
        ) : (
          <button type="button" className="secondary" disabled={busy || !csv} onClick={() => void send(true)}>
            {busy ? 'Checking…' : 'Check file'}
          </button>
        )}
      </div>
    </div>
  )
}
