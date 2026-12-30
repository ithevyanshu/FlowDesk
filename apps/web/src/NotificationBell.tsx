import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { Bell } from 'lucide-react'
import { api, formatDate } from './api'
import { Link } from './nav/Link'

interface Inbox {
  unread: number
  items: { id: string; title: string; body: string; url: string; readAt: string | null; createdAt: string }[]
}
const EVERY = 60_000

/** What notification rules told this person, with how many they haven't read. Looks again every minute while the page is in view. */
export function NotificationBell() {
  const { pathname } = useLocation()
  const [inbox, setInbox] = useState<Inbox | null>(null)
  const [failed, setFailed] = useState(false)
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === pathname
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let current = true
    const load = () => {
      if (document.hidden) return
      api<Inbox>('/notifications')
        .then((next) => {
          if (!current) return
          setInbox(next)
          setFailed(false)
        })
        .catch(() => current && setFailed(true))
    }
    load()
    const timer = setInterval(load, EVERY)
    document.addEventListener('visibilitychange', load)
    return () => {
      current = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', load)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpenOn(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpenOn(null)
      box.current?.querySelector('button')?.focus()
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const read = (ids?: string[]) =>
    api<Inbox>('/notifications/read', { body: { ids } })
      .then(setInbox)
      .catch(() => setFailed(true))
  const unread = inbox?.unread ?? 0

  return (
    <div className="bell" ref={box}>
      <button type="button" className="icon bell-btn" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-expanded={open} onClick={() => setOpenOn(open ? null : pathname)}>
        <Bell size={18} strokeWidth={1.5} aria-hidden="true" />
        {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <section className="bell-panel" aria-label="Notifications">
          <div className="bell-head">
            <h2>Notifications</h2>
            {unread > 0 && (
              <button type="button" className="link" onClick={() => void read()}>
                Mark all read
              </button>
            )}
          </div>
          {failed && <p role="alert">Could not load your notifications. They’ll be tried again in a minute.</p>}
          {inbox?.items.length === 0 && <p className="muted">Nothing yet. What your workspace’s notification rules tell you shows up here.</p>}
          {!!inbox?.items.length && (
            <ul>
              {inbox.items.map((n) => (
                <li key={n.id}>
                  <Link
                    to={n.url}
                    className={`bell-item${n.readAt ? '' : ' unread'}`}
                    onClick={() => {
                      setOpenOn(null)
                      if (!n.readAt) void read([n.id])
                    }}
                  >
                    <strong>
                      {n.title}
                      {!n.readAt && <span className="sr-only"> (unread)</span>}
                    </strong>
                    {n.body && <span className="bell-body">{n.body}</span>}
                    <span>{formatDate(n.createdAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
