import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { Link } from '../../nav/Link'
import { api, formatDate, type User } from '../../api'
import { dayText } from '../../deals'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

type Ask = 'question' | 'sales' | 'meeting' | 'correction'
interface Shared {
  id: string
  kind: 'call' | 'meeting' | 'email' | 'note' | 'task'
  title: string
  note: string
  dueDate: string | null
  doneOn: string | null
}
interface Home {
  me: { name: string; email: string | null; phone: string; jobTitle: string }
  company: { name: string; website: string; address: string; manager: string | null } | null
  colleagues: { name: string; jobTitle: string }[]
  shared: Shared[]
  asked: { id: string; about: Ask; title: string; answer: string; doneOn: string | null; askedAt: string }[]
}
const KIND = { call: 'Call', meeting: 'Meeting', email: 'Email', note: 'Note', task: 'To do' }
const ASK: Record<Ask, { label: string; title: string; hint: string }> = {
  question: { label: 'Ask a question', title: 'Your question', hint: 'If something is broken, report it under Support and tickets instead.' },
  sales: { label: 'Talk to sales', title: 'What you’re interested in', hint: 'How many, and by when, helps us give you a price.' },
  meeting: { label: 'Ask for a meeting', title: 'What it’s about', hint: 'Say which days and times suit you.' },
  correction: { label: 'Correct my details', title: 'What’s wrong', hint: 'Write what it should be. We change it, then answer here.' },
}

/** A customer's own pages: who looks after them, what's planned, and what they asked for. Tickets are in the support portal. */
export default function Customer({ user }: { user: User }) {
  const { section } = useParams()
  const [data, setData] = useState<Home | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(() => {
    api<Home>('/crm-portal')
      .then(setData)
      .catch(() => setError('Could not load your account. Reload the page to try again.'))
  }, [])
  useEffect(load, [load, section])
  if (error) return <ErrorLine>{error}</ErrorLine>
  if (!data) return <Loading />
  if (section === 'company') return <Details data={data} />
  if (section === 'meetings') return <Meetings data={data} />
  if (section === 'requests') return <Requests data={data} onSent={setData} />
  if (section) return <p>This page doesn’t exist. <Link to="/customer">Go home</Link></p>
  return <Start user={user} data={data} />
}

function Start({ user, data }: { user: User; data: Home }) {
  const coming = data.shared.filter((a) => !a.doneOn)
  const waiting = data.asked.filter((a) => !a.doneOn)
  return (
    <section className="portal">
      <div>
        <h1>Hello, {user.name.split(' ')[0]}</h1>
        {data.company && (
          <p className="muted">
            {data.company.name}
            {data.company.manager && `. ${data.company.manager} looks after you.`}
          </p>
        )}
      </div>
      <div className="portal-ask">
        {(['sales', 'meeting', 'question'] as const).map((k) => (
          <Link key={k} to={`/customer/requests?about=${k}`} className="ask">
            <span className="ask-title">{ASK[k].label}</span>
            <span className="ask-note">{ASK[k].hint}</span>
          </Link>
        ))}
        <Link to="/portal" className="ask">
          <span className="ask-title">Get support</span>
          <span className="ask-note">Report a problem, request something or follow your tickets.</span>
        </Link>
      </div>
      <div className="panel">
        <div className="panel-head">
          <h2>Coming up</h2>
          <Link to="/customer/meetings">All meetings and calls</Link>
        </div>
        {coming.length ? <SharedList items={coming.slice(0, 5)} /> : <p className="muted">Nothing planned.</p>}
      </div>
      <div className="panel">
        <div className="panel-head">
          <h2>Waiting for our answer</h2>
          <Link to="/customer/requests">All your requests</Link>
        </div>
        {waiting.length ? <AskedList items={waiting.slice(0, 5)} /> : <p className="muted">Nothing waiting.</p>}
      </div>
    </section>
  )
}

function Facts({ rows }: { rows: [string, string | null][] }) {
  return (
    <dl className="facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value || <span className="muted">We don’t have it</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

function Details({ data: { me, company, colleagues } }: { data: Home }) {
  return (
    <section className="portal">
      <div className="toolbar">
        <h1>Your details</h1>
        <Link to="/customer/requests?about=correction" className="button secondary">
          Correct my details
        </Link>
      </div>
      <div className="panel">
        <h2>You</h2>
        <Facts rows={[['Name', me.name], ['Job title', me.jobTitle], ['Email', me.email], ['Phone', me.phone]]} />
      </div>
      {company && (
        <div className="panel">
          <h2>{company.name}</h2>
          <Facts rows={[['Website', company.website], ['Address', company.address]]} />
        </div>
      )}
      {colleagues.length > 0 && (
        <div className="panel">
          <h2>Colleagues who use this portal</h2>
          <ul className="link-list">
            {colleagues.map((c, i) => (
              <li key={i}>
                {c.name}
                {c.jobTitle && <span className="muted">{c.jobTitle}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function SharedList({ items }: { items: Shared[] }) {
  return (
    <ul className="customer-list">
      {items.map((a) => (
        <li key={a.id}>
          <strong>{a.title}</strong>
          <span className="muted small">
            {KIND[a.kind]}, {a.doneOn ? dayText(a.doneOn) : a.dueDate ? dayText(a.dueDate) : 'day not set yet'}
          </span>
          {a.note && <p className="prewrap">{a.note}</p>}
        </li>
      ))}
    </ul>
  )
}

function Meetings({ data }: { data: Home }) {
  const coming = data.shared.filter((a) => !a.doneOn)
  const past = data.shared.filter((a) => a.doneOn)
  return (
    <section className="portal">
      <div className="toolbar">
        <h1>Meetings and calls</h1>
        <Link to="/customer/requests?about=meeting" className="button secondary">
          Ask for a meeting
        </Link>
      </div>
      <div className="panel">
        <h2>Coming up</h2>
        {coming.length ? <SharedList items={coming} /> : <p className="muted">Nothing planned.</p>}
      </div>
      {past.length > 0 && (
        <div className="panel">
          <h2>Earlier</h2>
          <SharedList items={past} />
        </div>
      )}
    </section>
  )
}

function AskedList({ items }: { items: Home['asked'] }) {
  return (
    <ul className="customer-list">
      {items.map((a) => (
        <li key={a.id}>
          <strong>{a.title}</strong>
          <span className="muted small">
            Sent {formatDate(a.askedAt)}, {a.doneOn ? `done ${dayText(a.doneOn)}` : 'waiting for us'}
          </span>
          {a.answer && <p className="prewrap">{a.answer}</p>}
        </li>
      ))}
    </ul>
  )
}

function Requests({ data, onSent }: { data: Home; onSent: (home: Home) => void }) {
  const [params, setParams] = useSearchParams()
  const asked = params.get('about') as Ask | null
  const about = asked && Object.hasOwn(ASK, asked) ? asked : 'question'
  const [sent, setSent] = useState(0)
  const { busy, error, run } = useRun(() => setSent((n) => n + 1), 'Could not send it. Try again.')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => onSent(await api<Home>('/crm-portal/requests', { body: { about, title: form.get('title'), message: form.get('message') } })))
  }
  return (
    <section className="portal">
      <h1>Requests</h1>
      <form className="noteform" key={sent} onSubmit={submit}>
        <label>
          What do you need?
          <select value={about} onChange={(e) => setParams({ about: e.target.value }, { replace: true })}>
            {Object.entries(ASK).map(([k, { label }]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {ASK[about].title}
          <input name="title" required minLength={2} maxLength={200} />
        </label>
        <label>
          More about it
          <textarea name="message" rows={4} maxLength={4000} />
          <span className="hint">{ASK[about].hint}</span>
        </label>
        <div className="row">
          <button type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </div>
        <ErrorLine>{error}</ErrorLine>
        {sent > 0 && !error && (
          <p role="status">Sent. {data.company?.manager ? `${data.company.manager} gets it.` : 'We get it.'} The answer will be here.</p>
        )}
      </form>
      <div className="panel">
        <h2>What you asked</h2>
        {data.asked.length ? <AskedList items={data.asked} /> : <p className="muted">Nothing yet.</p>}
      </div>
    </section>
  )
}
