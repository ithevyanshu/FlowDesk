import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { useGo } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api, formatDate } from '../../api'
import { EmployeePicker, formatDay, readEmployee } from '../../hr'
import { STAGE, type Stage } from '../../hiring'
import { useLoad } from '../../leave'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

type Verdict = 'yes' | 'unsure' | 'no'
interface Candidate {
  id: string
  name: string
  part: 'hr' | 'manager' | 'interviewer'
  opening: { id: string; number: string; title: string; open: boolean }
  stage: Stage
  cv: string | null
  contact?: { email: string; phone: string; source: string }
  offerState?: 'made' | 'accepted' | 'declined' | null
  offer?: { pay: string; startOn: string; terms: string } | null
  employee?: string | null
  notes: { id: string; author: string; text: string; createdAt: string }[]
  interviews: { id: string; startsAt: string; minutes: number; place: string; cancelled: boolean; mine: boolean; interviewers: { number: string; name: string; mine: boolean; givenAt: string | null; verdict: Verdict | null; note: string | null }[] }[]
}
const VERDICT = { yes: 'Hire', unsure: 'Not sure', no: 'Don’t hire' }
const OFFER = { made: 'Waiting for their answer', accepted: 'Accepted', declined: 'Declined' }

/** One candidate: all of it for HR and the hiring manager, their CV and one's own say for an interviewer. */
export default function CandidatePage() {
  const { id } = useParams()
  const go = useGo()
  const path = `/hr/candidates/${id}`
  const { data: c, error, reload } = useLoad<Candidate>(path)
  const [open, setOpen] = useState<'interview' | 'offer' | 'hire' | 'contact' | null>(null)
  const act = useRun(reload)
  const [now] = useState(() => Date.now())
  if (error) return <p className="empty">{error}</p>
  if (!c) return <Loading />
  const full = c.part !== 'interviewer'
  const hr = c.part === 'hr'
  const decided = c.stage === 'hired' || c.stage === 'rejected' || c.stage === 'withdrawn'
  const done = () => (setOpen(null), reload())
  return (
    <section className="narrow-wide">
      <RecordHeader
        back={full ? { to: `/hr/openings/${c.opening.id}`, label: c.opening.title } : { to: '/hr/interviews', label: 'My interviews' }}
        title={c.name}
        meta={full ? `${STAGE[c.stage]}, for ${c.opening.title}` : c.opening.title}
        actions={
          c.cv && (
            <a className="button secondary" href={`/api${path}/cv`} download>
              Download the CV
            </a>
          )
        }
      />
      <ErrorLine>{act.error}</ErrorLine>
      {c.contact && (
        <>
          <dl className="facts plan-facts">
            {(
              [
                ['Email', c.contact.email],
                ['Phone', c.contact.phone],
                ['Came from', c.contact.source],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value || 'Not given'}</dd>
              </div>
            ))}
          </dl>
          {open === 'contact' ? (
            <Contact path={path} candidate={c} onDone={done} onCancel={() => setOpen(null)} />
          ) : (
            <button type="button" className="link" onClick={() => setOpen('contact')}>
              Change their details
            </button>
          )}
        </>
      )}
      {c.employee && (
        <p>
          Hired: <Link to={`/hr/people/${c.employee}`}>open their employee record</Link>. Start their joining checklist there.
        </p>
      )}
      {full && c.stage !== 'hired' && <Move key={c.stage} path={path} stage={c.stage} onDone={reload} />}

      <h2>Interviews</h2>
      {c.interviews.length === 0 && <p className="empty">None planned.</p>}
      <ul className="corrections">
        {c.interviews.map((i) => {
          const say = i.mine && i.interviewers.some((p) => p.mine && !p.givenAt)
          return (
            <li key={i.id}>
              <p>
                <strong>{formatDate(i.startsAt)}</strong>, {i.minutes} minutes{i.place && `, ${i.place}`}
                {i.cancelled && ' (cancelled)'}
              </p>
              {!i.cancelled &&
                i.interviewers.map((p) => (
                  <div key={p.number}>
                    <span>
                      {p.name}: {p.verdict ? <strong>{VERDICT[p.verdict]}</strong> : <span className="muted">nothing said yet</span>}
                    </span>
                    {p.note && <p className="prewrap muted">{p.note}</p>}
                  </div>
                ))}
              {say && (Date.parse(i.startsAt) < now ? <Feedback id={i.id} onDone={reload} /> : <p className="hint">You can say what you thought here after the interview.</p>)}
              {full && !i.cancelled && Date.parse(i.startsAt) > now && (
                <button type="button" className="link" disabled={act.busy} onClick={() => window.confirm('Cancel this interview? The interviewers are told; tell the candidate yourself.') && void act.run(() => api(`/hr/interviews/${i.id}/cancel`, { body: {} }))}>
                  Cancel it
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {full &&
        !decided &&
        (open === 'interview' ? (
          <Plan path={path} onDone={done} onCancel={() => setOpen(null)} />
        ) : (
          <button type="button" className="secondary" onClick={() => setOpen('interview')}>
            Plan an interview
          </button>
        ))}

      {full && (c.offerState || (hr && !decided)) && (
        <>
          <h2>Offer</h2>
          {c.offerState && <p>{OFFER[c.offerState]}</p>}
          {c.offer && (
            <>
              <p>
                {c.offer.pay}, from {formatDay(c.offer.startOn)}
              </p>
              {c.offer.terms && <p className="prewrap muted">{c.offer.terms}</p>}
            </>
          )}
          {hr && !decided && (
            <>
              {open === 'offer' && <Offer path={path} offer={c.offer} onDone={done} onCancel={() => setOpen(null)} />}
              {open === 'hire' && <Hire path={path} startOn={c.offer?.startOn} onDone={(number) => void go(`/hr/people/${number}`)} onCancel={() => setOpen(null)} />}
              {open !== 'offer' && open !== 'hire' && (
                <div className="leave-actions">
                  {c.offerState === 'accepted' && (
                    <button type="button" onClick={() => setOpen('hire')}>
                      Make them an employee
                    </button>
                  )}
                  {c.offerState === 'made' && (
                    <>
                      <button type="button" disabled={act.busy} onClick={() => void act.run(() => api(`${path}/offer/answer`, { body: { accepted: true } }))}>
                        They accepted
                      </button>
                      <button type="button" className="secondary" disabled={act.busy} onClick={() => void act.run(() => api(`${path}/offer/answer`, { body: { accepted: false } }))}>
                        They declined
                      </button>
                    </>
                  )}
                  <button type="button" className="secondary" onClick={() => setOpen('offer')}>
                    {c.offerState ? 'Change the offer' : 'Record an offer'}
                  </button>
                </div>
              )}
              <p className="hint">FlowDesk sends the candidate nothing. Only HR sees what’s offered.</p>
            </>
          )}
        </>
      )}

      {full && (
        <>
          <h2>Notes</h2>
          <Note path={path} key={c.notes.length} onDone={reload} />
          <ol className="feed">
            {c.notes.map((n) => (
              <li key={n.id} className="event">
                <span>
                  <strong>{n.author}</strong> <span className="prewrap">{n.text}</span>
                </span>
                <span className="muted small">{formatDate(n.createdAt)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
      {hr && c.stage !== 'hired' && (
        <p>
          <button type="button" className="secondary danger" disabled={act.busy} onClick={() => window.confirm(`Delete ${c.name} for good, with their CV and everything noted?`) && void act.run(async () => (await api(path, { method: 'DELETE' }), void go(`/hr/openings/${c.opening.id}`)))}>
            Delete this candidate
          </button>
        </p>
      )}
    </section>
  )
}

function Buttons({ busy, label, onCancel }: { busy: boolean; label: string; onCancel?: () => void }) {
  return (
    <div className="row">
      <button type="submit" disabled={busy}>
        {label}
      </button>
      {onCancel && (
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  )
}

function Contact({ path, candidate: c, onDone, onCancel }: { path: string; candidate: Candidate; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        void run(() => api(path, { method: 'PATCH', body: Object.fromEntries(new FormData(e.currentTarget)) }))
      }}
    >
      <div className="leave-fields">
        <label>
          Name
          <input name="name" required minLength={2} maxLength={200} defaultValue={c.name} />
        </label>
        <label>
          Email
          <input name="email" type="email" maxLength={254} defaultValue={c.contact?.email} />
        </label>
        <label>
          Phone
          <input name="phone" type="tel" maxLength={60} defaultValue={c.contact?.phone} />
        </label>
        <label>
          Where they came from
          <input name="source" maxLength={200} defaultValue={c.contact?.source} />
        </label>
      </div>
      <Buttons busy={busy} label="Save" onCancel={onCancel} />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Move({ path, stage, onDone }: { path: string; stage: Stage; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  const to = (['new', 'screening', 'interview', 'rejected', 'withdrawn'] as const).filter((s) => s !== stage)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(() => api(`${path}/stage`, { body: { stage: form.get('stage'), note: form.get('note') } }))
      }}
    >
      <div className="leave-fields">
        <label>
          Move to
          <select name="stage">
            {to.map((s) => (
              <option key={s} value={s}>
                {STAGE[s]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Why
          <input name="note" maxLength={4000} />
          <span className="hint">About the job, not the person: a candidate may ask to read it.</span>
        </label>
      </div>
      <Buttons busy={busy} label="Move" />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Plan({ path, onDone, onCancel }: { path: string; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run, setError } = useRun(onDone)
  const [panel, setPanel] = useState([0])
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          const interviewers = (await Promise.all(panel.map((k) => readEmployee(String(form.get(`person${k}`) ?? ''))))).filter((n) => n !== null)
          await api(`${path}/interviews`, { body: { startsAt: new Date(String(form.get('startsAt'))).toISOString(), minutes: Number(form.get('minutes')), place: form.get('place'), interviewers } })
        })
      }}
    >
      <div className="leave-fields">
        <label>
          When
          <input name="startsAt" type="datetime-local" required onChange={() => setError('')} />
        </label>
        <label>
          Minutes
          <input name="minutes" type="number" min={10} max={600} required defaultValue={60} />
        </label>
        <label>
          Where
          <input name="place" maxLength={500} placeholder="A room or a video link" />
        </label>
        {panel.map((k, i) => (
          <EmployeePicker key={k} label={i ? 'And' : 'Who interviews'} name={`person${k}`} />
        ))}
      </div>
      {panel.length < 10 && (
        <button type="button" className="link" onClick={() => setPanel([...panel, panel.length])}>
          Add another interviewer
        </button>
      )}
      <p className="hint">They get an email with a link to the CV. Tell the candidate yourself.</p>
      <Buttons busy={busy} label="Plan the interview" onCancel={onCancel} />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Feedback({ id, onDone }: { id: string; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        void run(() => api(`/hr/interviews/${id}/feedback`, { body: Object.fromEntries(new FormData(e.currentTarget)) }))
      }}
    >
      <label>
        Should we hire them?
        <select name="verdict" required defaultValue="">
          <option value="" disabled>
            Choose one
          </option>
          {Object.entries(VERDICT).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Why
        <textarea name="note" rows={4} required minLength={3} maxLength={5000} />
        <span className="hint">The hiring manager and HR read it. You can’t change it afterwards. Write about the job: a candidate may ask to read it.</span>
      </label>
      <Buttons busy={busy} label="Send what I thought" />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Offer({ path, offer, onDone, onCancel }: { path: string; offer?: Candidate['offer']; onDone: () => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        void run(() => api(`${path}/offer`, { method: 'PUT', body: Object.fromEntries(new FormData(e.currentTarget)) }))
      }}
    >
      <div className="leave-fields">
        <label>
          Pay
          <input name="pay" required maxLength={200} defaultValue={offer?.pay} placeholder="As you put it in the letter" autoFocus />
        </label>
        <label>
          Starts on
          <input name="startOn" type="date" required defaultValue={offer?.startOn} />
        </label>
      </div>
      <label>
        Other terms
        <textarea name="terms" rows={3} maxLength={4000} defaultValue={offer?.terms} />
      </label>
      <Buttons busy={busy} label="Save the offer" onCancel={onCancel} />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Hire({ path, startOn, onDone, onCancel }: { path: string; startOn?: string; onDone: (number: string) => void; onCancel: () => void }) {
  const { busy, error, run } = useRun(() => {})
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const joinedOn = new FormData(e.currentTarget).get('joinedOn')
        void run(async () => onDone((await api<{ number: string }>(`${path}/hire`, { body: { joinedOn } })).number))
      }}
    >
      <label>
        First day
        <input name="joinedOn" type="date" required defaultValue={startOn} />
        <span className="hint">Their record gets the opening’s job title, department and hiring manager, and their CV. Enter their pay there yourself.</span>
      </label>
      <Buttons busy={busy} label="Make them an employee" onCancel={onCancel} />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}

function Note({ path, onDone }: { path: string; onDone: () => void }) {
  const { busy, error, run } = useRun(onDone)
  return (
    <form
      className="noteform"
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        void run(() => api(`${path}/notes`, { body: { text: new FormData(e.currentTarget).get('text') } }))
      }}
    >
      <label>
        Add a note
        <textarea name="text" rows={2} required maxLength={4000} />
        <span className="hint">HR and the hiring manager read it.</span>
      </label>
      <Buttons busy={busy} label="Add the note" />
      <ErrorLine>{error}</ErrorLine>
    </form>
  )
}
