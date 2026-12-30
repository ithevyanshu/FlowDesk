import { useEffect, useMemo, useState } from 'react'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import { RecordHeader } from '../../Record'
import { ErrorLine, Loading } from '../../RecordParts'

interface Node {
  id: string
  number: string
  name: string
  jobTitle: string
  department: string | null
  managerId: string | null
}

/** Who reports to whom, as a tree that opens a level at a time. */
export default function OrgChart() {
  const [people, setPeople] = useState<Node[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    api<Node[]>('/hr/chart')
      .then(setPeople)
      .catch(() => setError('Could not load the chart'))
  }, [])
  const under = useMemo(() => {
    const teams = new Map<string | null, Node[]>()
    for (const p of people ?? []) teams.set(p.managerId, [...(teams.get(p.managerId) ?? []), p])
    return teams
  }, [people])
  const tops = under.get(null) ?? []
  // Whoever has a team is at the top of the company; the others just have no manager set.
  const heads = tops.filter((p) => under.has(p.id))
  const loose = tops.filter((p) => !under.has(p.id))
  return (
    <section>
      <RecordHeader back={{ to: '/hr/people', label: 'People' }} title="Organisation chart" meta={people ? `${people.length} ${people.length === 1 ? 'person' : 'people'}` : undefined} />
      <ErrorLine>{error}</ErrorLine>
      {!people && !error && <Loading />}
      {people?.length === 0 && <p className="empty">Nobody has been added yet.</p>}
      {heads.length > 0 && (
        <ul className="org-tree">
          {heads.map((p) => (
            <Branch key={p.id} person={p} under={under} depth={0} />
          ))}
        </ul>
      )}
      {loose.length > 0 && (
        <>
          <h2>Without a manager</h2>
          <ul className="org-tree">
            {loose.map((p) => (
              <Branch key={p.id} person={p} under={under} depth={0} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function Branch({ person, under, depth }: { person: Node; under: Map<string | null, Node[]>; depth: number }) {
  const team = under.get(person.id) ?? []
  const who = (
    <span className="org-person">
      <Link to={`/hr/people/${person.number}`}>{person.name}</Link>
      <span className="muted small">{[person.jobTitle, person.department].filter(Boolean).join(', ')}</span>
    </span>
  )
  if (!team.length) return <li className="org-leaf">{who}</li>
  return (
    <li>
      <details open={depth < 2}>
        <summary>
          {who}
          <span className="muted small org-count">
            {team.length} {team.length === 1 ? 'report' : 'reports'}
          </span>
        </summary>
        <ul>
          {team.map((p) => (
            <Branch key={p.id} person={p} under={under} depth={depth + 1} />
          ))}
        </ul>
      </details>
    </li>
  )
}
