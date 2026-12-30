import { useState } from 'react'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import { RecordHeader } from '../../Record'
import { ErrorLine, useRun } from '../../RecordParts'

interface Result {
  ok: boolean
  problems: { line: number; name?: string; message: string }[]
  created: { line: number; name: string; manager: string | null; department: string; account: boolean }[]
  skipped: { line: number; name: string }[]
  newDepartments: string[]
}

const COLUMNS = ['name', 'work_email', 'work_phone', 'job_title', 'department', 'location', 'manager', 'type', 'joined_on', 'probation_ends_on', 'date_of_birth', 'home_address', 'emergency_name', 'emergency_relation', 'emergency_phone', 'bank_holder', 'bank_name', 'bank_account', 'bank_ifsc', 'pan', 'uan', 'esi_number']
/** What one request may hold; a bigger file is brought in as two. */
const MAX_BYTES = 90_000

function template() {
  const url = URL.createObjectURL(new Blob([`${COLUMNS.join(',')}\n`], { type: 'text/csv' }))
  Object.assign(document.createElement('a'), { href: url, download: 'flowdesk-employees-template.csv' }).click()
  URL.revokeObjectURL(url)
}

/** Everyone at once from a CSV file. It's checked first, and adding is all or none. */
export default function ImportEmployees() {
  const [csv, setCsv] = useState('')
  const [checked, setChecked] = useState<Result | null>(null)
  const [done, setDone] = useState<Result | null>(null)
  const { busy, error, setError, run } = useRun(() => {}, 'Could not read the file')
  const people = (n: number) => `${n} ${n === 1 ? 'employee' : 'employees'}`

  const send = (dryRun: boolean) =>
    run(async () => {
      const result = await api<Result>('/hr/employees/import', { body: { csv, dryRun } })
      if (dryRun || !result.ok) return setChecked(result)
      setDone(result)
      setChecked(null)
      setCsv('')
    })

  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/hr/people', label: 'People' }} title="Import employees" />
      <div className="form import">
        <p className="muted">
          A CSV file with a header row. Only <code>name</code> is needed. Write dates as <code>2026-04-30</code>, and a manager as their work email or employee number. People whose work email is on a record already are left as they are, and someone whose work email matches a FlowDesk account is linked to it.{' '}
          <button type="button" className="link" onClick={template}>
            Download a template
          </button>
        </p>
        <label>
          File
          <input
            type="file"
            accept=".csv,text/csv"
            // Clear it first, so choosing the same file again after fixing it is read again.
            onClick={(e) => (e.currentTarget.value = '')}
            onChange={async (e) => {
              const file = e.target.files?.[0]
              setChecked(null)
              setDone(null)
              setError(file && file.size > MAX_BYTES ? 'That file is too big for one go. Split it in two, with managers in the first.' : '')
              setCsv(file && file.size <= MAX_BYTES ? await file.text() : '')
            }}
          />
        </label>
        <ErrorLine>{error}</ErrorLine>
        {checked && !checked.ok && (
          <div role="alert" className="import-problems">
            <p>Nobody was added. Fix these lines and choose the file again:</p>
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
        {checked?.ok && (
          <p role="status">
            {checked.created.length ? `Ready to add ${people(checked.created.length)}, ${checked.created.filter((c) => c.account).length} with a FlowDesk account.` : 'Everyone in this file is here already.'}
            {checked.newDepartments.length > 0 && ` New departments: ${checked.newDepartments.join(', ')}.`}
            {checked.skipped.length > 0 && ` ${people(checked.skipped.length)} here already will be left as they are.`}
          </p>
        )}
        {done && (
          <p role="status" className="notice">
            Added {people(done.created.length)}. <Link to="/hr/people">See everyone</Link>. If the file has private details in it, delete it from your computer now.
          </p>
        )}
        <div className="actions">
          {checked?.ok && checked.created.length > 0 ? (
            <button type="button" disabled={busy} onClick={() => void send(false)}>
              {busy ? 'Adding…' : `Add ${people(checked.created.length)}`}
            </button>
          ) : (
            <button type="button" disabled={busy || !csv} onClick={() => void send(true)}>
              {busy ? 'Checking…' : 'Check file'}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
