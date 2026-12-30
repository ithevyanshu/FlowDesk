import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router'
import { api, can, formatDate, type User } from '../api'
import { useBrand } from '../brand'
import { CustomersTag, CustomersToo, readVisibility } from '../CustomerVisibility'
import { fromLocalInput, toLocalInput } from '../changes'
import { usePaths } from '../paths'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { MeToo, ServiceState } from '../ServiceNotices'
import { dailyStatus, SERVICE_STATUS_LABEL, SERVICE_STATUSES, type ServiceDefinition, type ServiceStatus, type StatusNotice, type StatusPage } from '../status'

const dayName = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/** How every service is, what's wrong now and what was this week: for everyone, in the portal and on the desk. */
export default function ServiceStatusPage({ user }: { user: User }) {
  const portal = useLocation().pathname.startsWith('/portal')
  const [page, setPage] = useState<StatusPage | null>(null)
  const [error, setError] = useState('')
  const load = useCallback(
    () =>
      api<StatusPage>('/status')
        .then((p) => (setPage(p), setError('')))
        .catch(() => setError('Could not load the service status. Try again.')),
    [],
  )
  useEffect(() => void load(), [load])
  const subscription = useRun(() => void load(), 'Could not save that. Try again.')
  const staff = !portal && can(user, 'status_notices', 'write')
  const all = page ? [...page.notices, ...page.recent] : []
  const wrong = page?.services.filter((s) => s.status !== 'operational').length ?? 0

  return (
    <section className="narrow-wide">
      <RecordHeader
        title="Service status"
        meta={page && (page.services.length === 0 ? undefined : wrong === 0 ? 'Everything is working' : wrong === 1 ? '1 service has trouble' : `${wrong} services have trouble`)}
        related={!portal && can(user, 'services', 'write') ? [{ to: '/status/services', label: 'Set up services' }] : undefined}
        actions={
          !portal &&
          can(user, 'status_notices', 'create') &&
          !!page?.services.length && (
            <Link className="button" to="/status/new">
              Post a notice
            </Link>
          )
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {!page && !error && <Loading />}
      {page?.notices.map((n) => (
        <NoticeCard key={n.id} notice={n} staff={staff} services={page.services} onChanged={load} />
      ))}
      {page && page.services.length === 0 && (
        <p className="empty">No services are listed yet.{can(user, 'services', 'write') && !portal && <> Add the ones people ask about, such as email or VPN, under <Link to="/status/services">Set up services</Link>.</>}</p>
      )}
      {page && page.services.length > 0 && (
        <ul className="service-list">
          {page.services.map((s) => (
            <li key={s.id}>
              <div>
                <strong>{s.name}</strong>
                {s.description && <p className="muted small">{s.description}</p>}
              </div>
              <ol className="service-days" aria-label={`Last ${page.historyDays} days`}>
                {dailyStatus(s.id, all, page.historyDays).map((d) => (
                  <li key={d.day.toISOString()} className={d.status} title={`${dayName.format(d.day)}: ${SERVICE_STATUS_LABEL[d.status]}`}>
                    <span className="visually-hidden">
                      {dayName.format(d.day)}: {SERVICE_STATUS_LABEL[d.status]}
                    </span>
                  </li>
                ))}
              </ol>
              <ServiceState status={s.status} />
              <label className="check small">
                <input
                  type="checkbox"
                  checked={s.subscribed}
                  disabled={subscription.busy}
                  onChange={(e) => void subscription.run(() => api(`/status/services/${s.id}/subscription`, { method: e.target.checked ? 'PUT' : 'DELETE' }))}
                  aria-label={`Email me when ${s.name} changes`}
                />
                Email me
              </label>
            </li>
          ))}
        </ul>
      )}
      <ErrorLine>{subscription.error}</ErrorLine>
      {page && page.services.length > 0 && (
        <>
          <h2>Last {page.historyDays} days</h2>
          {page.recent.length === 0 ? <p className="muted">No trouble ended in this time.</p> : page.recent.map((n) => <NoticeCard key={n.id} notice={n} staff={false} services={[]} onChanged={load} />)}
        </>
      )}
      {staff && page && <Earlier />}
    </section>
  )
}

/** Notices older than the page shows, for the desk. */
function Earlier() {
  const [list, setList] = useState<{ items: StatusNotice[]; total: number; page: number } | null>(null)
  const { busy, error, run } = useRun(() => {}, 'Could not load earlier notices. Try again.')
  const more = () =>
    run(async () => {
      const next = await api<{ items: StatusNotice[]; total: number; page: number }>(`/status/notices/past?page=${(list?.page ?? 0) + 1}&pageSize=10`)
      setList((was) => ({ ...next, items: [...(was?.items ?? []), ...next.items.filter((n) => !was?.items.some((w) => w.id === n.id))] }))
    })
  return (
    <div className="earlier">
      {list && <h2>All resolved notices</h2>}
      {list?.items.map((n) => <NoticeCard key={n.id} notice={n} staff={false} services={[]} onChanged={() => {}} />)}
      <ErrorLine>{error}</ErrorLine>
      {(!list || list.page * 10 < list.total) && (
        <button type="button" className="secondary" disabled={busy} onClick={() => void more()}>
          {list ? 'Show more' : 'Show all resolved notices'}
        </button>
      )}
    </div>
  )
}

function NoticeCard({ notice, staff, services, onChanged }: { notice: StatusNotice; staff: boolean; services: { id: string; name: string }[]; onChanged: () => void }) {
  const paths = usePaths()
  const [adding, setAdding] = useState(false)
  const { org } = useBrand()
  const showing = useRun(onChanged)
  const forCustomers = notice.visibility === 'customers'
  const show = () => {
    if (!forCustomers && !window.confirm(`Show “${notice.title}” to customers? They’ll see its title and every update written so far, and the services they may see.`)) return
    void showing.run(() => api(`/status/notices/${notice.id}`, { method: 'PATCH', body: { visibility: forCustomers ? 'internal' : 'customers' } }))
  }
  return (
    <article className={notice.resolvedAt ? 'status-notice over' : 'status-notice'}>
      <h3>
        {notice.title} {!paths.portal && <CustomersTag value={notice.visibility} />}
      </h3>
      <p className="muted small">
        {formatDate(notice.startedAt)}
        {notice.resolvedAt ? ` to ${formatDate(notice.resolvedAt)}` : ', still going on'}
        {staff && notice.incident && (
          <>
            . Incident <Link to={paths.ticket(notice.incident.number)}>{notice.incident.number}</Link>
          </>
        )}
      </p>
      <ul className="notice-services">
        {notice.services.map((s) => (
          <li key={s.id}>
            {s.name} <ServiceState status={notice.resolvedAt ? s.peak : s.status} />
          </li>
        ))}
      </ul>
      <ol className="notice-updates">
        {notice.updates.map((u) => (
          <li key={u.id}>
            <time className="muted small">
              {formatDate(u.createdAt)}
              {u.author && `, ${u.author}`}
            </time>
            <p className="prewrap">{u.body}</p>
          </li>
        ))}
      </ol>
      {!notice.resolvedAt && <MeToo notice={notice} onJoined={onChanged} />}
      {staff && !notice.resolvedAt && !adding && (
        <div className="actions">
          <button type="button" className="secondary" onClick={() => setAdding(true)}>
            Add an update
          </button>
          {org?.crmEnabled && (
            <button type="button" className="secondary" disabled={showing.busy} onClick={show}>
              {forCustomers ? 'Hide from customers' : 'Show to customers'}
            </button>
          )}
        </div>
      )}
      <ErrorLine>{showing.error}</ErrorLine>
      {adding && <UpdateForm notice={notice} services={services} onDone={() => (setAdding(false), onChanged())} onCancel={() => setAdding(false)} />}
    </article>
  )
}

/** One select per service: how it is. */
function Impacts({ services, value, blank }: { services: { id: string; name: string }[]; value: (id: string) => ServiceStatus | ''; blank?: string }) {
  return (
    <div className="impacts">
      {services.map((s) => (
        <label key={s.id}>
          {s.name}
          <select name={`impact.${s.id}`} defaultValue={value(s.id)}>
            {blank && <option value="">{blank}</option>}
            {SERVICE_STATUSES.filter((x) => !blank || x !== 'operational').map((x) => (
              <option key={x} value={x}>
                {SERVICE_STATUS_LABEL[x]}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  )
}
const readImpacts = (form: FormData, services: { id: string }[]) =>
  services.flatMap((s) => {
    const status = String(form.get(`impact.${s.id}`) ?? '')
    return status ? [{ serviceId: s.id, status }] : []
  })

function UpdateForm({ notice, services, onDone, onCancel }: { notice: StatusNotice; services: { id: string; name: string }[]; onDone: () => void; onCancel: () => void }) {
  const [over, setOver] = useState(false)
  const { busy, error, run } = useRun(onDone)
  const others = services.filter((s) => !notice.services.some((n) => n.id === s.id))
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const incident = String(form.get('incident') ?? '').trim()
    void run(async () => {
      if (incident.toUpperCase() !== (notice.incident?.number ?? '')) await api(`/status/notices/${notice.id}`, { method: 'PATCH', body: { incident: incident || null } })
      await api(`/status/notices/${notice.id}/updates`, {
        body: { message: String(form.get('message')).trim(), services: over ? [] : [...readImpacts(form, notice.services), ...readImpacts(form, others)], resolve: over },
      })
    })
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        What’s new?
        <textarea name="message" rows={3} required maxLength={5000} autoFocus />
      </label>
      <label className="check">
        <input type="checkbox" checked={over} onChange={(e) => setOver(e.target.checked)} /> This is resolved
      </label>
      {!over && (
        <>
          <fieldset>
            <legend>How it is now</legend>
            <Impacts services={notice.services} value={(id) => notice.services.find((s) => s.id === id)!.status} />
          </fieldset>
          {others.length > 0 && (
            <details>
              <summary>Another service is affected</summary>
              <Impacts services={others} value={() => ''} blank="Not affected" />
            </details>
          )}
          <label>
            Incident (optional)
            <input name="incident" defaultValue={notice.incident?.number} placeholder="INC0001001" maxLength={20} />
          </label>
        </>
      )}
      {over && <input type="hidden" name="incident" value={notice.incident?.number ?? ''} />}
      <ErrorLine>{error}</ErrorLine>
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {over ? 'Resolve notice' : 'Post update'}
        </button>
      </div>
    </form>
  )
}

/** The desk tells everyone something is wrong. An incident's page opens it with ?incident=. */
export function NewNotice() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [now] = useState(() => toLocalInput(new Date().toISOString()))
  const [services, setServices] = useState<ServiceDefinition[] | null>(null)
  const { busy, error, setError, run } = useRun(() => navigate('/status'), 'Could not post the notice. Try again.')
  useEffect(() => {
    api<ServiceDefinition[]>('/status/services')
      .then((list) => setServices(list.filter((s) => s.active)))
      .catch(() => setError('Could not load the services. Reload the page.'))
  }, [setError])

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const text = (k: string) => String(form.get(k) ?? '').trim()
    const affected = readImpacts(form, services ?? [])
    const shown = readVisibility(event.currentTarget)
    if (!affected.length) return setError('Say how at least one service is affected')
    // Left as it was: now, to the second.
    const startedAt = text('startedAt') === now ? undefined : fromLocalInput(text('startedAt'))
    void run(() =>
      api('/status/notices', { body: { title: text('title'), message: text('message'), services: affected, ...shown, ...(startedAt && { startedAt }), ...(text('incident') && { incident: text('incident') }) } }),
    )
  }
  return (
    <section className="narrow">
      <RecordHeader back={{ to: '/status', label: 'Service status' }} title="Post a notice" meta="Everyone sees it in the portal until you resolve it." />
      <form className="form" onSubmit={save}>
        <fieldset>
          <legend>Affected services</legend>
          {services && !services.length && <p className="muted">No services are listed yet. Ask an admin to add them.</p>}
          <Impacts services={services ?? []} value={() => ''} blank="Not affected" />
        </fieldset>
        <label>
          Title
          <input name="title" required minLength={3} maxLength={200} defaultValue={params.get('title') ?? ''} placeholder="Email is slow to arrive" />
        </label>
        <label>
          Message
          <textarea name="message" rows={4} required maxLength={5000} placeholder="What people will notice, and what you’re doing about it" />
        </label>
        <label>
          Started
          <input name="startedAt" type="datetime-local" required max={now} defaultValue={now} />
        </label>
        <label>
          Incident (optional)
          <input name="incident" defaultValue={params.get('incident') ?? ''} placeholder="INC0001001" maxLength={20} />
          <small>People with the same problem join it instead of raising their own ticket. They can read it once they do.</small>
        </label>
        <CustomersToo hint="In their portal, with those of its services they may see. The incident stays internal." />
        <ErrorLine>{error}</ErrorLine>
        <div className="actions">
          <button type="submit" disabled={busy || !services?.length}>
            {busy ? 'Posting…' : 'Post notice'}
          </button>
        </div>
      </form>
    </section>
  )
}

/** Admin: the services on the status page. */
export function StatusServices() {
  const [services, setServices] = useState<ServiceDefinition[] | null>(null)
  const [editing, setEditing] = useState<ServiceDefinition | 'new' | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(
    () =>
      api<ServiceDefinition[]>('/status/services')
        .then((list) => (setServices(list), setFailed(false)))
        .catch(() => setFailed(true)),
    [],
  )
  const { busy, error, setError, run } = useRun(() => (setEditing(null), void load()))
  useEffect(() => void load(), [load])
  const value = editing === 'new' ? null : editing

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const body = {
      name: String(form.get('name')).trim(),
      description: String(form.get('description')).trim(),
      position: Number(form.get('position') || 0),
      active: form.has('active'),
      ...readVisibility(event.currentTarget),
    }
    void run(() => api(`/status/services${value ? `/${value.id}` : ''}`, { method: value ? 'PUT' : 'POST', body }))
  }

  return (
    <section className="narrow">
      <RecordHeader
        back={{ to: '/status', label: 'Service status' }}
        title="Services"
        meta="What people depend on. Each one’s status comes from its open notices."
        actions={
          !editing && (
            <button type="button" onClick={() => setEditing('new')}>
              New service
            </button>
          )
        }
      />
      {editing ? (
        <form className="form" onSubmit={save}>
          <label>
            Name
            <input name="name" required minLength={2} maxLength={80} defaultValue={value?.name} placeholder="VPN" autoFocus />
          </label>
          <label>
            Description (optional)
            <input name="description" maxLength={300} defaultValue={value?.description} placeholder="Working from outside the office" />
          </label>
          <label>
            Place in the list
            <input name="position" type="number" min={0} max={9999} defaultValue={value?.position ?? (services?.length ?? 0) + 1} />
          </label>
          <label className="check">
            <input name="active" type="checkbox" defaultChecked={value?.active ?? true} /> On the status page
          </label>
          <CustomersToo value={value?.visibility} hint="On their status page, with what notices for customers say about it." />
          <ErrorLine>{error}</ErrorLine>
          <div className="actions">
            <button type="button" className="secondary" onClick={() => (setEditing(null), setError(''))}>
              Cancel
            </button>
            <button type="submit" disabled={busy}>
              Save service
            </button>
          </div>
        </form>
      ) : (
        <>
          <ErrorLine>{failed ? 'Could not load the services. Reload the page.' : ''}</ErrorLine>
          {services?.length === 0 && <p className="empty">None yet. Add the ones people ask about first, such as email, VPN or Wi-Fi.</p>}
          <ul className="setup-list">
            {services?.map((s) => (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong> <CustomersTag value={s.visibility} />
                  <p className="muted small">
                    {s.description}
                    {!s.active && ' Not on the status page'}
                  </p>
                </div>
                <button type="button" className="link" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                  Edit
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
