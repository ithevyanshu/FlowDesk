import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { useGo } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api, formatDate } from '../../api'
import { EmployeePicker, readEmployee, TYPE_LABEL, useHrMe, type Department, useHrHome } from '../../hr'
import { useLoad } from '../../leave'
import { ListTable, type Column } from '../../ListTable'
import { STAGE, type Stage } from '../../hiring'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

interface Opening {
  id: string
  number: string
  title: string
  departmentId: string | null
  department: string | null
  location: string
  type: keyof typeof TYPE_LABEL
  description: string
  positions: number
  state: 'open' | 'paused' | 'closed'
  hiringManager: { id: string; number: string; name: string } | null
}
const OPENING = { open: 'Open', paused: 'Paused', closed: 'Closed' }

type ListedOpening = Opening & { active: number; hired: number }
const OPENINGS: Column<ListedOpening>[] = [
  { key: 'number', label: 'Number', className: 'num', render: (o) => <Link to={`/hr/openings/${o.id}`}>{o.number}</Link>, sortValue: (o) => o.number },
  { key: 'title', label: 'Title', render: (o) => o.title },
  { key: 'state', label: 'State', render: (o) => OPENING[o.state] },
  { key: 'department', label: 'Department', render: (o) => o.department ?? <span className="muted">None</span>, sortValue: (o) => o.department },
  { key: 'active', label: 'To decide about', className: 'qty', render: (o) => o.active, sortValue: (o) => o.active },
  { key: 'hired', label: 'Hired', className: 'qty', render: (o) => `${o.hired} of ${o.positions}`, sortValue: (o) => o.hired },
  { key: 'manager', label: 'Hiring manager', render: (o) => o.hiringManager?.name ?? <span className="muted">None</span>, sortValue: (o) => o.hiringManager?.name, default: false },
  { key: 'location', label: 'Location', render: (o) => o.location, default: false },
  { key: 'type', label: 'Type', render: (o) => TYPE_LABEL[o.type], default: false },
]

/** The openings someone hires for; all of them for HR. */
export default function Hiring() {
  const home = useHrHome()
  const me = useHrMe()
  const go = useGo()
  const { data, error } = useLoad<ListedOpening[]>('/hr/openings')
  const [adding, setAdding] = useState(false)
  return (
    <section className="narrow-wide">
      <RecordHeader back={home} title="Openings" related={me?.number ? [{ to: '/hr/interviews', label: 'My interviews' }] : []} />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data && (
        <ListTable
          list="openings"
          columns={OPENINGS}
          rows={data}
          rowKey={(o) => o.id}
          empty={me?.hr ? 'No openings yet' : 'You aren’t hiring for anything. HR adds openings and says who hires for each.'}
        />
      )}
      {me?.hr &&
        (adding ? (
          <OpeningForm onDone={(o) => void go(`/hr/openings/${o.id}`)} onCancel={() => setAdding(false)} />
        ) : (
          <button type="button" className="add-below" onClick={() => setAdding(true)}>
            Add an opening
          </button>
        ))}
      {me?.hr && <Keeping />}
    </section>
  )
}

function Keeping() {
  const { data, reload } = useLoad<{ candidateMonths: number | null }>('/hr/settings')
  const { busy, error, run } = useRun(reload)
  if (!data) return null
  return (
    <section className="form hr-setup" aria-labelledby="keeping">
      <h2 id="keeping">How long candidates are kept</h2>
      <form
        className="noteform"
        key={data.candidateMonths}
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault()
          const candidateMonths = Number(new FormData(e.currentTarget).get('months')) || null
          void run(() => api('/hr/settings', { method: 'PATCH', body: { candidateMonths } }))
        }}
      >
        <label>
          Delete those turned down or withdrawn after this many months
          <input name="months" type="number" min={1} max={120} defaultValue={data.candidateMonths ?? ''} />
          <span className="hint">With their CV and everything noted, for good. Empty keeps them until HR deletes them. Tell candidates how long you keep their details.</span>
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            Save
          </button>
        </div>
        <ErrorLine>{error}</ErrorLine>
      </form>
    </section>
  )
}

function OpeningForm({ opening, onDone, onCancel }: { opening?: Opening; onDone: (o: Opening) => void; onCancel: () => void }) {
  const departments = useLoad<Department[]>('/hr/departments')
  const { busy, error, run } = useRun(() => {})
  if (!departments.data) return null
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          const body = {
            title: form.get('title'),
            departmentId: form.get('departmentId') || null,
            location: form.get('location'),
            type: form.get('type'),
            positions: Number(form.get('positions')),
            description: form.get('description'),
            hiringManager: await readEmployee(String(form.get('hiringManager'))),
            ...(opening && { state: form.get('state') }),
          }
          onDone(await api<Opening>(`/hr/openings${opening ? `/${opening.id}` : ''}`, { method: opening ? 'PATCH' : 'POST', body }))
        })
      }}
    >
      <label>
        Job title
        <input name="title" required minLength={2} maxLength={200} defaultValue={opening?.title} autoFocus />
      </label>
      <div className="leave-fields">
        <EmployeePicker label="Who hires for it" name="hiringManager" initial={opening?.hiringManager} hint="They see its candidates, not what you offer." />
        <label>
          Department
          <select name="departmentId" defaultValue={opening?.departmentId ?? ''}>
            <option value="">None</option>
            {departments.data.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Location
          <input name="location" maxLength={200} defaultValue={opening?.location} />
        </label>
        <label>
          Employment
          <select name="type" defaultValue={opening?.type}>
            {Object.entries(TYPE_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          People to hire
          <input name="positions" type="number" min={1} max={500} required defaultValue={opening?.positions ?? 1} />
        </label>
        {opening && (
          <label>
            State
            <select name="state" defaultValue={opening.state}>
              {Object.entries(OPENING).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <label>
        What the job is
        <textarea name="description" rows={5} maxLength={10000} defaultValue={opening?.description} />
      </label>
      <div className="row">
        <button type="submit" disabled={busy}>
          {opening ? 'Save' : 'Add the opening'}
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

export function OpeningPage() {
  const { id } = useParams()
  const me = useHrMe()
  const { data: o, error, reload } = useLoad<Opening & { candidates: { id: string; name: string; stage: Stage; createdAt: string }[] }>(`/hr/openings/${id}`)
  const [open, setOpen] = useState<'edit' | 'add' | null>(null)
  if (error) return <p className="empty">{error}</p>
  if (!o) return <Loading />
  const done = () => (setOpen(null), reload())
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={{ to: '/hr/openings', label: 'Openings' }}
        title={o.title}
        meta={[o.number, OPENING[o.state], o.department, o.location, TYPE_LABEL[o.type], o.hiringManager && `${o.hiringManager.name} hires`].filter(Boolean).join(', ')}
        actions={
          me?.hr && (
            <button type="button" className="secondary" onClick={() => setOpen('edit')}>
              Edit
            </button>
          )
        }
      />
      {open === 'edit' && <OpeningForm opening={o} onDone={done} onCancel={() => setOpen(null)} />}
      {o.description && <p className="prewrap">{o.description}</p>}
      <h2>Candidates</h2>
      {o.candidates.length === 0 && <p className="empty">None yet.</p>}
      {(Object.keys(STAGE) as Stage[])
        .map((stage) => ({ stage, of: o.candidates.filter((c) => c.stage === stage) }))
        .filter(({ of }) => of.length)
        .map(({ stage, of }) => (
          <section key={stage} aria-label={STAGE[stage]}>
            <h3>
              {STAGE[stage]} <span className="muted">{of.length}</span>
            </h3>
            <ul className="link-list">
              {of.map((c) => (
                <li key={c.id}>
                  <Link to={`/hr/candidates/${c.id}`}>{c.name}</Link>
                  <span className="link-title muted">Added {formatDate(c.createdAt)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      {o.state !== 'closed' && (open === 'add' ? <AddCandidate id={o.id} onDone={done} onCancel={() => setOpen(null)} /> : (
        <button type="button" onClick={() => setOpen('add')}>
          Add a candidate
        </button>
      ))}
    </section>
  )
}

function AddCandidate({ id, onDone, onCancel }: { id: string; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone, 'Could not add them. Try again.')
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const body = new FormData(e.currentTarget)
        if (!(body.get('file') as File | null)?.size) body.delete('file')
        void run(() => api(`/hr/openings/${id}/candidates`, { body }))
      }}
    >
      <div className="leave-fields">
        <label>
          Name
          <input name="name" required minLength={2} maxLength={200} autoFocus />
        </label>
        <label>
          Email
          <input name="email" type="email" maxLength={254} />
        </label>
        <label>
          Phone
          <input name="phone" type="tel" maxLength={60} />
        </label>
        <label>
          Where they came from
          <input name="source" maxLength={200} placeholder="Such as a referral" />
        </label>
        <label>
          CV
          <input name="file" type="file" />
          <span className="hint">A PDF, an image or an Office document.</span>
        </label>
      </div>
      <div className="row">
        <button type="submit" disabled={busy}>
          Add the candidate
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

export function MyInterviews() {
  const home = useHrHome()
  const { data, error } = useLoad<{ id: string; startsAt: string; minutes: number; place: string; givenAt: string | null; candidate: { id: string; name: string }; opening: string }[]>('/hr/interviews/mine')
  const [now] = useState(() => Date.now())
  return (
    <section className="narrow-wide">
      <RecordHeader back={home} title="My interviews" related={[{ to: '/hr/openings', label: 'Openings' }]} />
      <ErrorLine>{error}</ErrorLine>
      {!data && !error && <Loading />}
      {data?.length === 0 && <p className="empty">None. You get an email when you’re asked to interview someone.</p>}
      <ul className="link-list">
        {data?.map((i) => (
          <li key={i.id}>
            <Link to={`/hr/candidates/${i.candidate.id}`}>
              {i.candidate.name}, {i.opening}
            </Link>
            <span className="link-title muted">
              {formatDate(i.startsAt)}, {i.minutes} minutes{i.place && `, ${i.place}`}
              {i.givenAt ? '. You’ve said what you thought' : Date.parse(i.startsAt) < now && <span className="late">. Say what you thought</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
