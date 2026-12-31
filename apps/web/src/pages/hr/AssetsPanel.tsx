import { useEffect, useState } from 'react'
import { api, can, type User, usesDesk } from '../../api'
import { AssetState, type AssetStatus } from '../../assets'
import type { Employee } from '../../hr'
import { Link } from '../../nav/Link'

/** The assets in their name: what they give back when they leave. */
export function AssetsPanel({ me, employee }: { me: User; employee: Employee }) {
  const [assets, setAssets] = useState<{ id: string; tag: string; name: string; class: string; status: AssetStatus }[] | null>(null)
  useEffect(() => {
    api<typeof assets>(`/hr/employees/${employee.number}/assets`)
      .then(setAssets)
      .catch(() => {})
  }, [employee.number])
  if (!assets?.length) return null
  const opens = usesDesk(me) && can(me, 'assets', 'read')
  return (
    <>
      <h2>Assets {employee.self ? 'you have' : 'they have'}</h2>
      <ul className="link-list">
        {assets.map((a) => (
          <li key={a.id}>
            {opens ? <Link to={`/assets/${a.tag}`}>{a.tag}</Link> : <span>{a.tag}</span>} <span className="link-title">{a.name}</span> <span className="muted">{a.class}</span> <AssetState status={a.status} />
          </li>
        ))}
      </ul>
    </>
  )
}
