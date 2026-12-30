import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { api, ROLE_LABEL, type User } from '../api'
import { reloadMenuSections, type MenuSection, type MenuTopic } from '../nav/menuSections'
import { menuAddress } from '../nav/addresses'
import { pagesFor } from '../nav/modules'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'

const ROLES = ['agent', 'manager', 'approver', 'list_editor', 'hr', 'viewer', 'problem_manager', 'change_manager', 'asset_manager', 'knowledge_editor', 'desk_setup', 'people_admin'] as const
type MenuRole = (typeof ROLES)[number]
interface Section extends MenuSection {
  roles: MenuRole[]
}
const SITE = 'site'
const ICON = { size: 16, strokeWidth: 1.5, 'aria-hidden': true } as const

/** Admin: the workspace's own sections in the modules menu, and the topics in them. */
export default function MenuSections({ me }: { me: User }) {
  const [sections, setSections] = useState<Section[] | null>(null)
  const [editing, setEditing] = useState<Section | 'new' | null>(null)
  const { busy, error, setError, run } = useRun(() => {}, 'Could not change the menu. Try again.')
  useEffect(() => {
    api<Section[]>('/menu-sections/all')
      .then(setSections)
      .catch(() => setError('Could not load the sections. Reload the page to try again.'))
  }, [setError])
  const changed = (next: Section[]) => {
    setSections(next)
    reloadMenuSections()
  }
  const list = sections ?? []
  const swap = (i: number, by: -1 | 1) => {
    const ids = list.map((s) => s.id)
    ;[ids[i], ids[i + by]] = [ids[i + by], ids[i]]
    void run(async () => changed(await api<Section[]>('/menu-sections/order', { method: 'PUT', body: { ids } })))
  }
  const remove = (s: Section) => {
    if (window.confirm(`Delete the section ${s.name}, with its topics? The pages they lead to stay.`)) void run(async () => changed(await api<Section[]>(`/menu-sections/${s.id}`, { method: 'DELETE' })))
  }
  return (
    <section className="narrow-wide">
      <RecordHeader
        title="Menu sections"
        meta="Your own sections in the Modules menu, below FlowDesk’s. Each topic in one leads to a FlowDesk page or a website."
        actions={
          !editing &&
          sections && (
            <button type="button" onClick={() => setEditing('new')}>
              New section
            </button>
          )
        }
      />
      <ErrorLine>{error}</ErrorLine>
      {!sections && !error && <Loading />}
      {editing ? (
        <SectionForm
          key={editing === 'new' ? 'new' : editing.id}
          me={me}
          value={editing === 'new' ? null : editing}
          onDone={(next) => {
            changed(next)
            setEditing(null)
            setError('')
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <>
          {sections?.length === 0 && <p className="empty">None yet. Make one for the pages and websites your team opens most.</p>}
          <ul className="setup-list">
            {list.map((s, i) => (
              <li key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  <p className="muted small">
                    {s.topics.map((t) => t.label).join(', ')}. {s.roles.length ? `For ${s.roles.map((r) => ROLE_LABEL[r]).join(', ')}` : 'For everyone with the menu'}
                  </p>
                </div>
                <span className="stage-actions">
                  <button type="button" className="secondary icon" disabled={busy || i === 0} onClick={() => swap(i, -1)} aria-label={`Move ${s.name} up`}>
                    <ArrowUp {...ICON} />
                  </button>
                  <button type="button" className="secondary icon" disabled={busy || i === list.length - 1} onClick={() => swap(i, 1)} aria-label={`Move ${s.name} down`}>
                    <ArrowDown {...ICON} />
                  </button>
                  <button type="button" className="link" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>
                    Edit
                  </button>
                  <button type="button" className="link" disabled={busy} onClick={() => remove(s)} aria-label={`Delete ${s.name}`}>
                    Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** A FlowDesk address someone copied from the browser is a page here, not a website. */
const tidy = (address: string) => {
  const text = address.trim()
  return text.startsWith(`${window.location.origin}/`) ? text.slice(window.location.origin.length) : text
}

function SectionForm({ me, value, onDone, onCancel }: { me: User; value: Section | null; onDone: (next: Section[]) => void; onCancel: () => void }) {
  const nextKey = useRef(value?.topics.length ?? 1)
  const [topics, setTopics] = useState<(MenuTopic & { key: number })[]>(() => (value?.topics ?? [{ label: '', address: '' }]).map((t, key) => ({ ...t, address: menuAddress(t.address), key })))
  const [roles, setRoles] = useState<MenuRole[]>(value?.roles ?? [])
  const { busy, error, run } = useRun(() => {})
  const pages = pagesFor(me)
  const change = (key: number, to: Partial<MenuTopic>) => setTopics((all) => all.map((t) => (t.key === key ? { ...t, ...to } : t)))
  const move = (i: number, by: -1 | 1) =>
    setTopics((all) => {
      const next = [...all]
      ;[next[i], next[i + by]] = [next[i + by], next[i]]
      return next
    })
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = String(new FormData(event.currentTarget).get('name')).trim()
    const body = { name, roles, topics: topics.map((t) => ({ label: t.label.trim(), address: tidy(t.address) })) }
    void run(async () => onDone(await api<Section[]>(`/menu-sections${value ? `/${value.id}` : ''}`, { method: value ? 'PATCH' : 'POST', body })))
  }
  return (
    <form className="form" onSubmit={save}>
      <label>
        Name
        <input name="name" required minLength={2} maxLength={40} defaultValue={value?.name} placeholder="Team links" autoFocus />
      </label>
      <fieldset>
        <legend>Topics</legend>
        {topics.map((t, i) => (
          <TopicRow
            key={t.key}
            n={i + 1}
            topic={t}
            pages={pages}
            onChange={(to) => change(t.key, to)}
            onUp={i > 0 ? () => move(i, -1) : undefined}
            onDown={i < topics.length - 1 ? () => move(i, 1) : undefined}
            onRemove={topics.length > 1 ? () => setTopics((all) => all.filter((x) => x.key !== t.key)) : undefined}
          />
        ))}
        {topics.length < 30 && (
          <div>
            <button type="button" className="secondary" onClick={() => setTopics((all) => [...all, { label: '', address: '', key: nextKey.current++ }])}>
              Add topic
            </button>
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend>Who sees it</legend>
        <p className="hint">Tick nobody to show it to everyone at the service desk. Admins always see it. This only hides the section: what someone can open is still up to their access.</p>
        <div className="check-grid">
          {ROLES.filter((r) => r !== 'hr' || me.hrEnabled || roles.includes(r)).map((r) => (
            <label key={r} className="check">
              <input type="checkbox" checked={roles.includes(r)} onChange={(e) => setRoles(e.target.checked ? [...roles, r] : roles.filter((x) => x !== r))} />
              <span>{ROLE_LABEL[r]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Notice error={error} />
      <div className="actions">
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save section'}
        </button>
      </div>
    </form>
  )
}

function TopicRow({ n, topic, pages, onChange, onUp, onDown, onRemove }: { n: number; topic: MenuTopic; pages: ReturnType<typeof pagesFor>; onChange: (to: Partial<MenuTopic>) => void; onUp?: () => void; onDown?: () => void; onRemove?: () => void }) {
  const known = pages.flatMap((g) => g.pages).find((p) => p.to === topic.address)
  // An address that isn't in the list was typed, and stays typed while it's being changed.
  const [typing, setTyping] = useState(!!topic.address && !known)
  const pick = (to: string) => {
    if (to === SITE) {
      setTyping(true)
      return onChange({ address: '' })
    }
    const page = pages.flatMap((g) => g.pages).find((p) => p.to === to)
    // The page's own name, unless they gave the topic another.
    onChange({ address: to, ...(page && (!topic.label.trim() || topic.label === known?.label) && { label: page.label }) })
  }
  return (
    <div className="topic-row" role="group" aria-label={`Topic ${n}`}>
      <label>
        Leads to
        <select
          value={typing ? SITE : topic.address}
          required
          onChange={(e) => {
            if (e.target.value !== SITE) setTyping(false)
            pick(e.target.value)
          }}
        >
          <option value="">Choose a page</option>
          <option value={SITE}>A website or another address</option>
          {pages.map((g) => (
            <optgroup key={g.name} label={g.name}>
              {g.pages.map((p) => (
                <option key={p.to} value={p.to}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <label>
        Name in the menu
        <input value={topic.label} onChange={(e) => onChange({ label: e.target.value })} required maxLength={60} />
      </label>
      {typing && (
        <label className="topic-address">
          Address
          <input value={topic.address} onChange={(e) => onChange({ address: e.target.value })} required maxLength={500} placeholder="https://example.com or /tickets?status=" pattern="\s*(https?://|/).*" title="Start it with https:// or, for a page in FlowDesk, with /" />
        </label>
      )}
      <span className="stage-actions">
        <button type="button" className="secondary icon" disabled={!onUp} onClick={onUp} aria-label={`Move topic ${n} up`}>
          <ArrowUp {...ICON} />
        </button>
        <button type="button" className="secondary icon" disabled={!onDown} onClick={onDown} aria-label={`Move topic ${n} down`}>
          <ArrowDown {...ICON} />
        </button>
        <button type="button" className="secondary icon" disabled={!onRemove} onClick={onRemove} aria-label={`Remove topic ${n}`}>
          <X {...ICON} />
        </button>
      </span>
    </div>
  )
}
