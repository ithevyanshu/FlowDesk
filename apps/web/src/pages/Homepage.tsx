import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { isCustomer, isHr, isSales, type User, usesDesk } from '../api'
import { dashboardAddress, getHomepage, loadDashboards, loadUserSettings, newId, saveDashboards, setHomepage } from '../dashboards'
import { readyDashboards, seesDeskFigures } from '../homeWidgets'
import { currentAddress, deskAddress } from '../nav/addresses'
import { crmLinks, pagesFor } from '../nav/modules'
import { RecordHeader } from '../Record'
import { ErrorLine, Loading } from '../RecordParts'

/** Where someone starts when they haven't chosen. */
const usualHome = (user: User) => (usesDesk(user) ? '/dashboards' : isSales(user) ? '/crm' : isCustomer(user) ? '/customer' : isHr(user) ? '/hr' : '/portal')
const USUAL_NOTE = (user: User) =>
  usesDesk(user) ? 'The dashboard you picked last.' : isSales(user) ? 'The CRM’s home.' : isHr(user) ? 'The HR portal’s home.' : 'The self-service portal’s home.'

/** The page they chose. Someone at the desk who chose one of HR's before the desk had them gets the desk's. */
const chosenHome = (user: User) => {
  const home = getHomepage()
  return home && currentAddress(usesDesk(user) ? deskAddress(home) : home, usesDesk(user), isHr(user))
}

/** `/`: the page this person starts on. */
export function Home({ user }: { user: User }) {
  const { search, hash } = useLocation()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let current = true
    // Without their settings, FlowDesk's own choice does.
    loadUserSettings(user.id)
      .catch(() => {})
      .then(() => current && setReady(true))
    return () => {
      current = false
    }
  }, [user.id])
  // A customer's place is their account, and they choose no other.
  const chosen = ready && !isCustomer(user) ? chosenHome(user) : null
  if (!ready && !isCustomer(user)) return <Loading />
  return <Navigate to={chosen ?? { pathname: usualHome(user), search, hash }} replace />
}

/** Account menu, Homepage: choosing the page FlowDesk opens on. */
export default function HomepageSettings({ user }: { user: User }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    let current = true
    loadUserSettings(user.id)
      .then(() => current && setState('ready'))
      .catch(() => current && setState('failed'))
    return () => {
      current = false
    }
  }, [user.id])
  return (
    <section className="narrow">
      <RecordHeader title="Homepage" meta="The page FlowDesk opens on after you sign in, and where the logo takes you. Only you see this choice." related={[{ to: '/dashboards', label: 'Your dashboards' }]} />
      {state === 'loading' && <Loading />}
      {state === 'failed' && <ErrorLine>Could not load your settings. Reload the page to try again.</ErrorLine>}
      {state === 'ready' && <Choices user={user} />}
    </section>
  )
}

function Choices({ user }: { user: User }) {
  const navigate = useNavigate()
  const ready = [...(seesDeskFigures(user) ? [{ id: 'main', name: 'Service desk' }] : []), ...readyDashboards(user)]
  const [boards] = useState(() => loadDashboards(ready))
  const [home, setHome] = useState(() => chosenHome(user))
  const [saved, setSaved] = useState(false)
  const choose = (address: string | null) => {
    setHomepage(address)
    setHome(address)
    setSaved(true)
  }
  const pages = pagesFor(user).map((g) => ({ ...g, pages: g.pages.filter((p) => p.to !== '/' && !p.to.startsWith('/dashboards')) }))
  // Sales people have the whole CRM workspace, and no desk.
  if (isSales(user)) pages.unshift({ name: 'CRM', pages: crmLinks(user).map((l) => ({ to: l.to, label: l.to === '/crm' ? 'CRM home' : l.label })) })
  const known = pages.flatMap((g) => g.pages).some((p) => p.to === home)
  const board = boards.list.some((d) => dashboardAddress(d.id) === home)
  const page = home !== null && !board
  const option = (key: string, name: string, note: string | undefined, on: boolean, address: string | null) => (
    <label key={key} className="check">
      <input type="radio" name="homepage" checked={on} onChange={() => choose(address)} />
      <span>
        {name}
        {note && <span className="hint">{note}</span>}
      </span>
    </label>
  )
  return (
    <>
      <fieldset className="home-choices">
        <legend>Where to start</legend>
        {option('usual', 'FlowDesk’s choice', USUAL_NOTE(user), home === null, null)}
        {boards.list.map((d) => option(d.id, `${d.name} dashboard`, undefined, dashboardAddress(d.id) === home, dashboardAddress(d.id)))}
      </fieldset>
      <label>
        Or another page
        <select value={page ? home : ''} onChange={(e) => e.target.value && choose(e.target.value)}>
          <option value="">Choose a page</option>
          {page && !known && <option value={home}>{home}</option>}
          {pages
            .filter((g) => g.pages.length)
            .map((g) => (
              <optgroup key={g.name} label={g.name}>
                {g.pages.map((p) => (
                  <option key={p.to} value={p.to}>
                    {p.label}
                  </option>
                ))}
              </optgroup>
            ))}
        </select>
        <span className="hint">For any other page, such as a list with your filters on, open it and pick “Use this page as homepage” in the account menu.</span>
      </label>
      <p role="status" className="muted">
        {saved && (
          <>
            Saved. <Link to="/">Open your homepage</Link>
          </>
        )}
      </p>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          const id = newId()
          saveDashboards({ ...boards, active: id, list: [...boards.list, { id, name: 'New dashboard', widgets: [] }] })
          void navigate(dashboardAddress(id), { state: { edit: true } })
        }}
      >
        Make a new dashboard
      </button>
    </>
  )
}
