import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api } from './api'
import { AssetPicker, readAsset } from './AssetInputs'
import { AssetState, type Affected, type AssetBrief } from './assets'
import { ErrorLine, useRun } from './RecordParts'

interface Linked {
  items: AssetBrief[]
  affects: Affected[]
  canLink: boolean
}

/** The assets a ticket, change or problem is about, and what else stops with them. */
export function LinkedAssets({ record }: { record: string }) {
  const [data, setData] = useState<Linked | null>(null)
  const [adding, setAdding] = useState(false)
  const { busy, error, setError, run } = useRun(() => setAdding(false), 'Could not change the link. Try again.')
  const load = useCallback(
    () =>
      api<Linked>(`/assets/linked/${record}`)
        .then(setData)
        .catch(() => setData(null)),
    [record],
  )
  useEffect(() => void load(), [load])
  if (!data) return null
  return (
    <section className="related-list ticket-links" aria-labelledby="assets-title">
      <div className="related-list-head">
        <h2 id="assets-title">Assets</h2>
        {data.canLink && !adding && (
          <button type="button" className="secondary small" onClick={() => setAdding(true)}>
            Link asset
          </button>
        )}
      </div>
      {adding && (
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            void run(async () => setData(await api<Linked>(`/assets/${encodeURIComponent(await readAsset(form))}/links`, { body: { record } })))
          }}
        >
          <AssetPicker label="Asset" />
          <button type="submit" disabled={busy}>
            Link asset
          </button>
          <button type="button" className="secondary" onClick={() => (setAdding(false), setError(''))}>
            Cancel
          </button>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
      {data.items.length ? (
        <ul className="link-list">
          {data.items.map((a) => (
            <li key={a.id}>
              <Link to={`/assets/${a.tag}`}>{a.tag}</Link>
              <span className="link-title">
                {a.name} <span className="muted">{a.className}</span>
              </span>
              <AssetState status={a.status} />
              {data.canLink && (
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => void run(async () => setData(await api<Linked>(`/assets/${a.tag}/links/${record}`, { method: 'DELETE' })))}
                  aria-label={`Remove the link to ${a.tag}`}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">No assets linked.</p>
      )}
      <AlsoAffects items={data.affects} />
    </section>
  )
}

/** What depends on an asset, directly or through others. */
export function AlsoAffects({ items }: { items: Affected[] }) {
  if (!items.length) return null
  return (
    <div className="callout affects">
      <strong>Also affects {items.length === 1 ? '1 other asset' : `${items.length} other assets`}</strong>
      <ul>
        {items.map((a) => (
          <li key={a.id}>
            <Link to={`/assets/${a.tag}`}>{a.name}</Link>{' '}
            <span className="muted">
              {a.className}, through {a.through.name}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
