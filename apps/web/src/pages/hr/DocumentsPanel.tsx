import { useState, type FormEvent } from 'react'
import { api, formatDate } from '../../api'
import { formatDay, type Employee } from '../../hr'
import { todayText, useLoad } from '../../leave'
import { ErrorLine, useRun } from '../../RecordParts'

type Kind = 'contract' | 'offer' | 'identity' | 'certificate' | 'medical' | 'payslip' | 'other'
const KIND: Record<Kind, string> = { contract: 'Contract', offer: 'Offer letter', identity: 'Identity', certificate: 'Certificate', medical: 'Medical', payslip: 'Payslip', other: 'Other' }
const OWN: Kind[] = ['identity', 'certificate', 'medical', 'other']
interface HrDocument {
  id: string
  kind: Kind
  name: string
  fileName: string
  size: number
  shared: boolean
  expiresOn: string | null
  uploadedBy: string
  createdAt: string
}

/** Files about someone: all of them for HR, the shared ones for the employee. */
export function DocumentsPanel({ employee }: { employee: Employee }) {
  const hr = employee.canEdit
  const path = `/hr/employees/${employee.number}/documents`
  const { data, error, reload } = useLoad<HrDocument[]>(path)
  const [adding, setAdding] = useState(false)
  const add = useRun(() => (setAdding(false), reload()))
  const change = useRun(reload)
  const today = todayText()
  if (error) return <p className="error">{error}</p>
  if (!data) return null
  return (
    <section aria-labelledby="documents-title">
      <div className="related-list-head">
        <h2 id="documents-title">Documents</h2>
        <span className="related-list-actions">
          <button type="button" className="secondary small" onClick={() => setAdding(!adding)}>
            Add document
          </button>
        </span>
      </div>
      {adding && (
        <form
          className="noteform"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            form.set('shared', String(form.has('shared')))
            void add.run(() => api(path, { method: 'POST', body: form }))
          }}
        >
          <div className="leave-fields">
            <label>
              Name
              <input name="name" required minLength={2} maxLength={200} />
            </label>
            <label>
              Kind
              <select name="kind">
                {(hr ? (Object.keys(KIND) as Kind[]) : OWN).map((k) => (
                  <option key={k} value={k}>
                    {KIND[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Runs out on
              <input name="expiresOn" type="date" />
              <span className="hint">HR is reminded a month before.</span>
            </label>
          </div>
          <label>
            File
            <input name="file" type="file" required accept=".pdf,image/*,.txt,.csv,.docx,.xlsx,.pptx" />
            <span className="hint">A PDF, image, text or Office file, up to 10 MB. {hr ? '' : 'Only you and HR can open it.'}</span>
          </label>
          {hr && !employee.self && (
            <label className="check">
              <input type="checkbox" name="shared" /> {employee.name} can see it too
            </label>
          )}
          <div className="row">
            <button type="submit" disabled={add.busy}>
              {add.busy ? 'Adding…' : 'Add document'}
            </button>
            <button type="button" className="secondary" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
          <ErrorLine>{add.error}</ErrorLine>
        </form>
      )}
      {data.length ? (
        <ul className="link-list">
          {data.map((d) => (
            <li key={d.id}>
              <span className="link-title">
                <a href={`/api/hr/documents/${d.id}/file`} download={d.fileName}>
                  {d.name}
                </a>{' '}
                <span className="muted">
                  {KIND[d.kind]}, added {formatDate(d.createdAt)} by {d.uploadedBy}
                </span>
              </span>
              {d.expiresOn && <span className={d.expiresOn < today ? 'late' : 'muted'}>{d.expiresOn < today ? 'Ran out' : 'Runs out'} {formatDay(d.expiresOn)}</span>}
              {hr && (
                <>
                  <label className="check">
                    <input type="checkbox" checked={d.shared} disabled={change.busy} onChange={(e) => void change.run(() => api(`/hr/documents/${d.id}`, { method: 'PATCH', body: { shared: e.target.checked } }))} aria-label={`The employee sees ${d.name}`} /> Shared
                  </label>
                  <button type="button" className="link" disabled={change.busy} onClick={() => confirm(`Delete “${d.name}”? The file goes for good.`) && void change.run(() => api(`/hr/documents/${d.id}`, { method: 'DELETE' }))} aria-label={`Delete ${d.name}`}>
                    Delete
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{hr ? 'None yet.' : 'HR hasn’t shared any with you.'}</p>
      )}
      <ErrorLine>{change.error}</ErrorLine>
    </section>
  )
}
