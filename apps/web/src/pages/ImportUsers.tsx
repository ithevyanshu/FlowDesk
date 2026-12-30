import { useState } from 'react'
import { api, ApiError, type User } from '../api'
import { ErrorLine } from '../RecordParts'
import { ListTable } from '../ListTable'

interface Created {
  line: number
  name: string
  email: string
  roles: string[]
  group: string | null
  /** Null when they were emailed a link instead. */
  temporaryPassword: string | null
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
 * Each person is emailed a link to choose their password, or an admin takes temporary ones to hand
 * over: those are shown once, and each person chooses their own at sign-in.
 */
export default function ImportUsers({ me, onImported }: { me: User; onImported: () => void }) {
  const [csv, setCsv] = useState('')
  const [checked, setChecked] = useState<Result | null>(null)
  const [done, setDone] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Someone who isn't an admin never learns a password: the API emails links whatever is asked.
  const admin = me.roles.includes('admin')
  const [passwords, setPasswords] = useState<'email' | 'temporary'>('email')

  async function run(dryRun: boolean) {
    setBusy(true)
    setError('')
    try {
      const result = await api<Result>('/users/import', { body: { csv, dryRun, passwords } })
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
    ['name,email,temporary password', ...rows.map((r) => [r.name, r.email, r.temporaryPassword ?? ''].map(csvField).join(','))].join('\n') + '\n'

  const handOver = !!done?.created.some((c) => c.temporaryPassword)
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
      {admin ? (
        <label>
          Passwords
          <select value={passwords} onChange={(e) => setPasswords(e.target.value as typeof passwords)}>
            <option value="email">Email each person a link to choose theirs</option>
            <option value="temporary">Give me temporary passwords to hand over</option>
          </select>
          {passwords === 'email' && <span className="hint">Needs outgoing email that works.</span>}
        </label>
      ) : (
        <p className="muted small">Each new person gets an email with a link to choose their password.</p>
      )}
      <ErrorLine>{error}</ErrorLine>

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
            Created {done.created.length} {done.created.length === 1 ? 'account' : 'accounts'}.{' '}
            {handOver
              ? 'These temporary passwords are shown only now: download them and hand each one over in person or by chat. Each person chooses their own password at first sign-in.'
              : 'Each person has an email on its way with a link to choose their password.'}
          </p>
          {handOver && (
            <button type="button" className="secondary" onClick={() => download('flowdesk-temporary-passwords.csv', passwordsCsv(done.created))}>
              Download passwords
            </button>
          )}
          <ListTable
            list="imported-accounts"
            columns={[
              { key: 'name', label: 'Name', render: (c) => c.name },
              { key: 'email', label: 'Email', render: (c) => c.email },
              { key: 'roles', label: 'Roles', render: (c) => `${c.roles.join(', ')}${c.group ? `, in ${c.group}` : ''}` },
              ...(handOver ? [{ key: 'password', label: 'Temporary password', action: true, render: (c: Created) => <code>{c.temporaryPassword}</code> }] : []),
            ]}
            rows={done.created}
            rowKey={(c) => c.email}
          />
        </div>
      )}
    </details>
  )
}
