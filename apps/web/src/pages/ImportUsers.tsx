import { useState } from 'react'
import { api, ApiError } from '../api'

interface Created {
  line: number
  name: string
  email: string
  roles: string[]
  group: string | null
  temporaryPassword: string
}
interface Result {
  ok: boolean
  problems: { line: number; email?: string; message: string }[]
  created: Created[]
  skipped: { line: number; email: string }[]
}

const TEMPLATE = 'name,email,roles,group\nPriya Rao,priya.rao@example.com,requester,\nArjun Mehta,arjun.mehta@example.com,agent,Desktop Support\n'

const csvField = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  URL.revokeObjectURL(url)
}

/**
 * Adds a team from a CSV file. The file is checked first; creating is all or none.
 * Temporary passwords are shown once, to hand over; each person chooses their own at sign-in.
 */
export default function ImportUsers({ onImported }: { onImported: () => void }) {
  const [csv, setCsv] = useState('')
  const [checked, setChecked] = useState<Result | null>(null)
  const [done, setDone] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function run(dryRun: boolean) {
    setBusy(true)
    setError('')
    try {
      const result = await api<Result>('/users/import', { body: { csv, dryRun } })
      if (dryRun) setChecked(result)
      else {
        setDone(result)
        setChecked(null)
        setCsv('')
        onImported()
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not read the file')
    } finally {
      setBusy(false)
    }
  }

  const passwordsCsv = (rows: Created[]) =>
    ['name,email,temporary password', ...rows.map((r) => [r.name, r.email, r.temporaryPassword].map(csvField).join(','))].join('\n') + '\n'

  return (
    <details className="form import" open>
      <summary>
        <h2 className="form-title">Import people from a file</h2>
      </summary>
      <p className="muted">
        A CSV file with a header row: <code>name</code> and <code>email</code>, and optionally <code>roles</code> (separated by <code>;</code>,
        requester when empty) and <code>group</code> (agents, managers and admins only). People who already have an account are left as they are.{' '}
        <button type="button" className="link" onClick={() => download('flowdesk-import-template.csv', TEMPLATE)}>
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
            setCsv(file ? await file.text() : '')
          }}
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      {checked && !checked.ok && (
        <div role="alert" className="import-problems">
          <p>Nothing was created. Fix these lines and choose the file again:</p>
          <ul>
            {checked.problems.map((p) => (
              <li key={`${p.line}-${p.message}`}>
                Line {p.line}
                {p.email ? ` (${p.email})` : ''}: {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {checked?.ok && (
        <p role="status">
          {checked.created.length === 0
            ? 'Everyone in this file already has an account.'
            : `Ready to create ${checked.created.length} ${checked.created.length === 1 ? 'account' : 'accounts'}.`}
          {checked.skipped.length > 0 && ` ${checked.skipped.length} already ${checked.skipped.length === 1 ? 'has' : 'have'} one and will be left as is.`}
        </p>
      )}

      <div className="actions">
        {checked?.ok && checked.created.length > 0 ? (
          <button type="button" disabled={busy} onClick={() => run(false)}>
            {busy ? 'Creating…' : `Create ${checked.created.length} ${checked.created.length === 1 ? 'account' : 'accounts'}`}
          </button>
        ) : (
          <button type="button" disabled={busy || !csv} onClick={() => run(true)}>
            {busy ? 'Checking…' : 'Check file'}
          </button>
        )}
      </div>

      {done && done.created.length > 0 && (
        <div className="import-done">
          <p role="status">
            Created {done.created.length} {done.created.length === 1 ? 'account' : 'accounts'}. These temporary passwords are shown only now: download
            them and hand each one over in person or by chat. Each person chooses their own password at first sign-in.
          </p>
          <button type="button" className="secondary" onClick={() => download('flowdesk-temporary-passwords.csv', passwordsCsv(done.created))}>
            Download passwords
          </button>
          <table className="tickets admin">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Roles</th>
                <th>Temporary password</th>
              </tr>
            </thead>
            <tbody>
              {done.created.map((c) => (
                <tr key={c.email}>
                  <td>{c.name}</td>
                  <td>{c.email}</td>
                  <td>
                    {c.roles.join(', ')}
                    {c.group ? `, in ${c.group}` : ''}
                  </td>
                  <td>
                    <code>{c.temporaryPassword}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}
