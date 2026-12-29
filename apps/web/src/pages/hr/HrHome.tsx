import { useState } from 'react'
import { Link } from 'react-router'
import { formatDate, isHr, type User } from '../../api'
import { monthText } from '../../attendance'
import { formatDay, useHrMe, type HrMe } from '../../hr'
import { daysText, LeaveState, spanText, todayText, useLoad, type LeaveRequest, type MyLeave } from '../../leave'
import type { ChecklistTask } from '../../moves'
import { HR_WORK } from '../../nav/modules'
import { RecordHeader } from '../../Record'

/** The HR portal's home: what waits for an answer, someone's own leave and payslips, and HR's work. */
export default function HrHome({ user }: { user: User }) {
  const me = useHrMe()
  return (
    <section className="sales-home">
      <RecordHeader
        title={`Hello, ${user.name.split(' ')[0]}`}
        meta="Your leave, attendance, pay and reviews, and the people you work with."
        actions={
          me?.number && (
            <Link className="button" to="/people/leave">
              Ask for leave
            </Link>
          )
        }
      />
      {me && <Waiting me={me} />}
      {me?.number && <Mine />}
      {me && !me.number && <p className="empty">You don’t have an employee record here{isHr(user) ? '' : ', so there’s no leave or payslips to show. Ask HR to add one'}.</p>}
      <div className="portal-ask hr-links">
        {me?.number && <Card to="/people/me" title="My details" note="What HR has on you. Say so if something’s wrong." />}
        <Card to="/people" title="People" note="Find someone, their job and how to reach them." />
        <Card to="/people/chart" title="Organisation chart" note="Who reports to whom." />
        <Card to="/people/leave/team" title={me?.hr || me?.team ? 'Leave requests and calendar' : 'Leave calendar'} note={me?.hr || me?.team ? 'Answer requests, and see who’s away.' : 'Holidays, and your days off.'} />
      </div>
      {isHr(user) && (
        <>
          <h2>HR work</h2>
          <div className="hr-work">
            {HR_WORK.map((g) => (
              <section key={g.name} className="panel">
                <h3>{g.name}</h3>
                <ul>
                  {g.pages.map((p) => (
                    <li key={p.to}>
                      <Link to={p.to}>{p.label}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

const Card = ({ to, title, note }: { to: string; title: string; note: string }) => (
  <Link to={to} className="ask">
    <span className="ask-title">{title}</span>
    <span className="ask-note">{note}</span>
  </Link>
)

const Stat = ({ to, label, count }: { to: string; label: string; count: number }) => (
  <Link to={to} className="stat">
    <span className="stat-label">{label}</span>
    <span className="stat-value">{count}</span>
  </Link>
)

/** Only what there is: a row of zeros says nothing. */
function Waiting({ me }: { me: HrMe }) {
  // Someone's stand-in can have leave to answer without a team of their own.
  const leave = useLoad<LeaveRequest[]>('/hr/leave?state=pending').data?.filter((r) => r.yours).length ?? 0
  const tasks = useLoad<ChecklistTask[]>('/hr/tasks').data?.length ?? 0
  const [now] = useState(() => Date.now())
  const interviews = useLoad<{ id: string; startsAt: string; givenAt: string | null; candidate: { id: string; name: string } }[]>(me.number ? '/hr/interviews/mine' : null).data
  const next = interviews?.find((i) => Date.parse(i.startsAt) >= now)
  const unsaid = interviews?.filter((i) => !i.givenAt && Date.parse(i.startsAt) < now).length ?? 0
  return (
    <>
      {(leave > 0 || tasks > 0 || me.openCorrections > 0 || unsaid > 0) && (
        <div className="stat-row">
          {leave > 0 && <Stat to="/people/leave/team" label="Leave requests to answer" count={leave} />}
          {tasks > 0 && <Stat to="/people/tasks" label="Joining and leaving tasks" count={tasks} />}
          {me.openCorrections > 0 && <Stat to="/people/corrections" label="Corrections to make" count={me.openCorrections} />}
          {unsaid > 0 && <Stat to="/people/interviews" label="Interviews to write up" count={unsaid} />}
        </div>
      )}
      {next && (
        <p className="notice">
          You’re interviewing <Link to={`/people/candidates/${next.candidate.id}`}>{next.candidate.name}</Link> on {formatDate(next.startsAt)}.
        </p>
      )}
    </>
  )
}

function Mine() {
  const leave = useLoad<MyLeave>('/hr/leave/mine')
  const slips = useLoad<{ id: string; month: string }[]>('/hr/payslips/mine')
  const today = todayText()
  const coming = leave.data?.requests.filter((r) => r.toDay >= today && (r.state === 'approved' || r.state === 'pending')).sort((a, b) => a.fromDay.localeCompare(b.fromDay))
  const counted = leave.data?.balances.filter((b) => b.balance !== null)
  return (
    <div className="sales-panels">
      <div className="panel">
        <div className="panel-head">
          <h2>Leave left</h2>
          <Link to="/people/leave">My leave</Link>
        </div>
        {leave.error && <p className="error">{leave.error}</p>}
        {counted &&
          (counted.length ? (
            <dl className="hr-facts">
              {counted.map((b) => (
                <div key={b.typeId}>
                  <dt>{b.name}</dt>
                  <dd>{daysText(b.balance!)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="muted">HR hasn’t set up leave you save up.</p>
          ))}
        {leave.data && <p className="muted small">For the leave year to {formatDay(leave.data.year.to)}</p>}
      </div>
      <div className="panel">
        <h2>Your time off</h2>
        {coming &&
          (coming.length ? (
            <ul className="customer-list">
              {coming.slice(0, 4).map((r) => (
                <li key={r.id}>
                  <strong>{spanText(r)}</strong>
                  <span>
                    <span className="muted">{r.type}</span> <LeaveState state={r.state} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">None planned.</p>
          ))}
      </div>
      <div className="panel">
        <div className="panel-head">
          <h2>Payslips</h2>
          <Link to="/people/payslips">All payslips</Link>
        </div>
        {slips.error && <p className="error">{slips.error}</p>}
        {slips.data &&
          (slips.data.length ? (
            <ul className="customer-list">
              {slips.data.slice(0, 3).map((s) => (
                <li key={s.id}>
                  <Link to={`/people/payslips/${s.id}`}>{monthText(s.month)}</Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">None yet.</p>
          ))}
      </div>
    </div>
  )
}
