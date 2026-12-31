import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useParams } from 'react-router'
import { Link } from '../nav/Link'
import { api, ApiError, can, formatDate, type Activity, type User } from '../api'
import { AssetFields, AssetPicker, readAsset, readAssetForm } from '../AssetInputs'
import { ASSET_STATUS_LABEL, AssetState, classFields, RELATION_LABEL, type Asset, type AssetRelated, type AssetRelationType } from '../assets'
import { changeState } from '../changes'
import { CustomFacts } from '../FieldInputs'
import { useFields } from '../fields'
import { AlsoAffects } from '../LinkedAssets'
import { recordVisit } from '../nav/navStore'
import { problemState } from '../problems'
import { describeEdit, ErrorLine, History, LinkedRecords, Loading, useRun } from '../RecordParts'
import { UserFact } from '../UserLink'
import { Fact } from './TicketDetail'
import { RecordHeader } from '../Record'
import { useUnsaved, type Unsaved } from '../unsaved'

// The drawing brings its own library: load it only where there's something to draw.
const AssetGraph = lazy(() => import('../AssetGraph'))

/** One asset: what it is, what it needs and what needs it, and every ticket about it. */
export default function AssetDetail({ me }: { me: User }) {
  const { ref = '' } = useParams()
  const navigate = useNavigate()
  const [asset, setAsset] = useState<Asset | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const unsaved = useUnsaved(asset?.id, asset?.updatedAt, reload)
  const rules = useFields('assets', asset?.status)

  useEffect(() => {
    let current = true
    const path = `/assets/${encodeURIComponent(ref)}`
    Promise.all([api<Asset>(path), api<Activity[]>(`${path}/activity`)])
      .then(([a, log]) => {
        if (!current) return
        setError('')
        setAsset(a)
        setActivity(log)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Asset not found' : 'Could not load the asset'))
    return () => {
      current = false
    }
  }, [ref, version])
  useEffect(() => {
    if (asset) recordVisit({ path: `/assets/${asset.tag}`, label: asset.name, meta: asset.tag })
  }, [asset])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/assets">Back to assets</Link>
      </section>
    )
  if (!asset || (ref.toLowerCase() !== asset.tag.toLowerCase() && ref !== asset.id)) return <Loading />
  const path = `/assets/${encodeURIComponent(asset.tag)}`
  const link = (record: string) => api(`${path}/links`, { body: { record } }).then(reload)
  const unlink = (record: { number: string }) => api(`${path}/links/${record.number}`, { method: 'DELETE' }).then(reload)

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: '/assets', label: 'Assets' }}
        number={asset.tag}
        title={asset.name}
        badges={
          <>
            <AssetState status={asset.status} />
            <span className="muted">{asset.class.name}</span>
          </>
        }
        actions={
          <Link className="button secondary" to={`/assets/labels?q=${encodeURIComponent(asset.tag)}&one=${asset.id}`}>
            Print label
          </Link>
        }
      />
      <div className="detail-grid">
        <article>
          <dl className="facts plan-facts">
            {rules.show('owner') && <UserFact me={me} label="Owner" user={asset.owner} none="Nobody" />}
            {rules.show('support_group') && <Fact label="Support group" value={asset.group?.name ?? 'None'} />}
            {asset.company && (
              <div>
                <dt>Company</dt>
                <dd>
                  <Link to={`/crm/companies/${asset.company.number}`}>{asset.company.name}</Link>
                </dd>
              </div>
            )}
            {rules.show('location') && <Fact label="Location" value={asset.location || 'Not set'} />}
            {rules.show('serial') && <Fact label="Serial number" value={asset.serial || 'Not set'} />}
          </dl>
          {rules.show('description') && asset.description && <p className="prewrap">{asset.description}</p>}
          <CustomFacts fields={[...classFields(asset.class.fields), ...(asset.canEdit ? [] : rules.custom)]} values={{ ...asset.custom, ...asset.attributes }} />
          <Relations key={asset.id} asset={asset} path={path} onChanged={reload} />
          <AlsoAffects items={asset.affects} />
          <History activity={activity} describe={describe} />
        </article>
        <aside>
          {asset.canEdit && (
            <EditPanel
              key={unsaved.key}
              me={me}
              unsaved={unsaved}
              asset={asset}
              onSaved={(tag) => {
                if (tag !== asset.tag) navigate(`/assets/${tag}`, { replace: true })
                else reload()
              }}
            />
          )}
          <dl className="facts">
            <Fact label="Added" value={formatDate(asset.createdAt)} />
            <Fact label="Updated" value={formatDate(asset.updatedAt)} />
          </dl>
        </aside>
      </div>

      <LinkedRecords
        id="asset-tickets-title"
        title="Tickets"
        items={asset.tickets}
        to={(t) => `/tickets/${t.number}`}
        empty="No incidents or requests about it yet."
        addLabel="Link a record"
        numberHint="INC, REQ, CHG or PRB number"
        onAdd={link}
        onRemove={unlink}
      />
      {me.access?.changes?.read && (
        <LinkedRecords id="asset-changes-title" title="Changes" items={asset.changes} to={(c) => `/changes/${c.number}`} state={changeState} empty="No changes to it yet." onRemove={unlink} />
      )}
      {me.access?.problems?.read && (
        <LinkedRecords id="asset-problems-title" title="Problems" items={asset.problems} to={(p) => `/problems/${p.number}`} state={problemState} empty="No problems with it yet." onRemove={unlink} />
      )}
    </section>
  )
}

/** Both directions as lists, with a drawing of what's around it. */
function Relations({ asset, path, onChanged }: { asset: Asset; path: string; onChanged: () => void }) {
  const [adding, setAdding] = useState(false)
  const { busy, error, setError, run } = useRun(() => (setAdding(false), onChanged()), 'Could not change the relationship. Try again.')
  const remove = (r: AssetRelated) => run(() => api(`${path}/relations/remove`, { body: { type: r.type, asset: r.asset.tag, reverse: r.reverse } }))
  const list = (title: string, items: AssetRelated[], none: string) => (
    <div>
      <h3>{title}</h3>
      {items.length ? (
        <ul className="link-list">
          {items.map((r) => (
            <li key={`${r.type}:${r.asset.id}`}>
              <span className="relation-type">{RELATION_LABEL[r.type][r.reverse ? 1 : 0]}</span>
              <Link className="link-title" to={`/assets/${r.asset.tag}`}>
                {r.asset.name}
              </Link>
              {asset.canEdit && (
                <button type="button" className="link" disabled={busy} onClick={() => void remove(r)} aria-label={`Remove the relationship with ${r.asset.name}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{none}</p>
      )}
    </div>
  )
  return (
    <section className="related-list" aria-labelledby="relations-title">
      <div className="related-list-head">
        <h2 id="relations-title">Relationships</h2>
        {asset.canEdit && !adding && (
          <button type="button" className="secondary small" onClick={() => setAdding(true)}>
            Add relationship
          </button>
        )}
      </div>
      {adding && (
        <form
          className="link-form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault()
            const form = new FormData(e.currentTarget)
            const [type, way] = String(form.get('type')).split(':') as [AssetRelationType, string]
            void run(async () => api(`${path}/relations`, { body: { type, reverse: way === 'back', asset: await readAsset(form) } }))
          }}
        >
          <label>
            This asset
            <select name="type">
              {(Object.keys(RELATION_LABEL) as AssetRelationType[]).flatMap((t) => [
                <option key={t} value={`${t}:forward`}>
                  {RELATION_LABEL[t][0].toLowerCase()}
                </option>,
                <option key={`${t}:back`} value={`${t}:back`}>
                  {t === 'connects_to' ? 'is connected from' : t === 'depends_on' ? 'is needed by' : 'hosts'}
                </option>,
              ])}
            </select>
          </label>
          <AssetPicker label="Asset" exclude={asset.tag} />
          <button type="submit" disabled={busy}>
            Add
          </button>
          <button type="button" className="secondary" onClick={() => (setAdding(false), setError(''))}>
            Cancel
          </button>
        </form>
      )}
      <ErrorLine>{error}</ErrorLine>
      <div className="asset-columns">
        {list('What it needs', asset.relations.filter((r) => !r.reverse), 'Nothing recorded.')}
        {list('What needs it', asset.relations.filter((r) => r.reverse), 'Nothing recorded.')}
      </div>
      {asset.relations.length > 0 && (
        <Suspense fallback={null}>
          <AssetGraph tag={asset.tag} version={asset.relations.map((r) => r.type + r.asset.id).join()} />
        </Suspense>
      )}
    </section>
  )
}

function EditPanel({ me, asset, unsaved, onSaved }: { me: User; asset: Asset; unsaved: Unsaved; onSaved: (tag: string) => void }) {
  const rules = useFields('assets', asset.status)
  const { busy, error, run } = useRun(() => {})
  return (
    <form
      className="edit"
      onChange={(e) => unsaved.mark(e.currentTarget)}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(async () => {
          const body = await readAssetForm(form, rules.custom)
          // An unticked box isn't in the form: say so, so it's cleared.
          for (const f of asset.class.fields) if (f.type === 'checkbox' && body.classId === asset.class.id) body.attributes[f.key] ??= false
          const saved = await api<Asset>(`/assets/${encodeURIComponent(asset.tag)}`, { method: 'PATCH', body })
          unsaved.clear()
          onSaved(saved.tag)
        })
      }}
    >
      <AssetFields asset={asset} companies={can(me, 'companies', 'read')} show={rules.show} required={rules.required} custom={rules.custom} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const LABELS = { tag: 'asset tag', name: 'name', class: 'class', status: 'status', serial: 'serial number', location: 'location', description: 'description', owner: 'owner', group: 'support group', company: 'company' }

function describe(a: Activity): string {
  const c = { ...a.changes }
  if (a.action === 'created') return `added the ${String(c.class?.to).toLowerCase()}${c.owner ? ` for ${String(c.owner.to)}` : ''}`
  if (a.action === 'linked') return `linked ${String(c.record?.to)}`
  if (a.action === 'unlinked') return `unlinked ${String(c.record?.from)}`
  if (a.action === 'related' || a.action === 'unrelated') {
    const words = RELATION_LABEL[c.relation?.to as AssetRelationType]?.[c.reverse?.to ? 1 : 0].toLowerCase()
    return `${a.action === 'related' ? 'added' : 'removed'} “${words} ${String(c.asset?.to)}”`
  }
  if (c.status) c.status = { from: ASSET_STATUS_LABEL[c.status.from as keyof typeof ASSET_STATUS_LABEL], to: ASSET_STATUS_LABEL[c.status.to as keyof typeof ASSET_STATUS_LABEL] }
  return describeEdit({ ...a, changes: c }, LABELS, ['description'])
}
