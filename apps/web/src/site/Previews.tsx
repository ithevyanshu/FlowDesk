import { Search } from 'lucide-react'
import { STEPS } from './steps'

/**
 * Small pieces of FlowDesk drawn for the homepage, with made-up people. Unlike a screenshot they stay
 * readable on a phone and follow the theme. The ticket is the page's own content; the other two are
 * pictures, so what looks like a button in them is hidden from screen readers and can't be focused.
 */

export function TicketPath() {
  return (
    <div className="site-ticket">
      <p className="site-ticket-head">
        <span>INC0001011</span>
        <strong>Can’t sign in to the HR portal</strong>
        <span>P2, high</span>
      </p>
      <ol className="site-path">
        {STEPS.map((s) => (
          <li key={s.state} className={s.state === 'Resolved' ? 'done' : undefined}>
            <h3>
              {s.state} <time>{s.at}</time>
            </h3>
            <p>{s.what}</p>
            <div className="site-shows">{s.shows}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}

const WEEK: [day: string, date: number, kind: 'off' | 'holiday' | 'work'][] = [
  ['Mon', 4, 'off'],
  ['Tue', 5, 'holiday'],
  ['Wed', 6, 'off'],
  ['Thu', 7, 'off'],
  ['Fri', 8, 'work'],
]

export function LeavePreview() {
  return (
    <div className="site-piece" role="img" aria-label="A leave request in the HR portal: Vikram Shah asks for earned leave from 4 to 7 January. It counts as 3 days, because the 5th is a holiday. His manager can approve or decline it.">
      <p className="site-piece-title">
        <strong>Vikram Shah</strong>
        <span>Earned leave, 4 to 7 January</span>
      </p>
      <div className="site-week">
        {WEEK.map(([day, date, kind]) => (
          <span key={day} className={kind}>
            {day}
            <b>{date}</b>
            {kind === 'holiday' && 'Holiday'}
          </span>
        ))}
      </div>
      <p>3 days off his balance. The holiday doesn’t count.</p>
      <div className="site-piece-actions">
        <span className="button">Approve</span>
        <span className="button secondary">Decline</span>
      </div>
    </div>
  )
}

export function HelpPreview() {
  return (
    <div className="site-piece" role="img" aria-label="The self-service portal: typing “vpn drops” suggests the article “Fix VPN drops when working from home” before a ticket is raised.">
      <div className="site-find">
        <Search size={18} strokeWidth={1.5} aria-hidden />
        vpn drops
      </div>
      <p className="site-piece-title">
        <strong>Fix VPN drops when working from home</strong>
        <span>Help article</span>
      </p>
      <p>Still stuck? Report an incident</p>
    </div>
  )
}
