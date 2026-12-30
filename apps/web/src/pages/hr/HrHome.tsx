import { useState } from 'react'
import { Link } from '../../nav/Link'
import { formatDate, isHr, type User } from '../../api'
import { useHrMe, type HrMe } from '../../hr'
import { useLoad, type LeaveRequest } from '../../leave'
import type { ChecklistTask } from '../../moves'
import { HR_WORK } from '../../nav/modules'
import { RecordHeader } from '../../Record'
import { LeaveLeft, PayslipsPanel, TimeOff } from './MyPanels'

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
            <Link className="button" to="/hr/leave">
              Ask for leave
            </Link>
          )
        }
      />
      {me && <Waiting me={me} />}
      {me?.number && <Mine />}
      {me && !me.number && <p className="empty">You don’t have an employee record here{isHr(user) ? '' : ', so there’s no leave or payslips to show. Ask HR to add one'}.</p>}
      <div className="portal-ask hr-links">
        {me?.number && <Card to="/hr/me" title="My details" note="What HR has on you. Say so if something’s wrong." />}
        <Card to="/hr/people" title="People" note="Find someone, their job and how to reach them." />
        <Card to="/hr/people/chart" title="Organisation chart" note="Who reports to whom." />
        <Card to="/hr/leave/team" title={me?.hr || me?.team ? 'Leave requests and calendar' : 'Leave calendar'} note={me?.hr || me?.team ? 'Answer requests, and see who’s away.' : 'Holidays, and your days off.'} />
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
          {leave > 0 && <Stat to="/hr/leave/team" label="Leave requests to answer" count={leave} />}
          {tasks > 0 && <Stat to="/hr/tasks" label="Joining and leaving tasks" count={tasks} />}
          {me.openCorrections > 0 && <Stat to="/hr/corrections" label="Corrections to make" count={me.openCorrections} />}
          {unsaid > 0 && <Stat to="/hr/interviews" label="Interviews to write up" count={unsaid} />}
        </div>
      )}
      {next && (
        <p className="notice">
          You’re interviewing <Link to={`/hr/candidates/${next.candidate.id}`}>{next.candidate.name}</Link> on {formatDate(next.startsAt)}.
        </p>
      )}
    </>
  )
}

const Mine = () => (
  <div className="sales-panels">
    <LeaveLeft />
    <TimeOff />
    <PayslipsPanel />
  </div>
)
