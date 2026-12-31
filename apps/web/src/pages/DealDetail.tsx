import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { Link } from '../nav/Link'
import { api, ApiError, can, formatDate, type Activity, type User } from '../api'
import { CustomerDocuments } from '../CustomerWork'
import { Timeline } from '../activities'
import { DealFields, readDealForm } from '../DealInputs'
import { CloseDate, dayText, DealStageName, money, type DealRecord, type DealStageList } from '../deals'
import { CustomFacts } from '../FieldInputs'
import { useFields } from '../fields'
import { recordVisit } from '../nav/navStore'
import { describeEdit, ErrorLine, History, Loading, StatusActions, useRun } from '../RecordParts'
import { UserFact } from '../UserLink'
import { Fact } from './TicketDetail'
import { RecordHeader } from '../Record'
import { useUnsaved, useWrite, type Unsaved } from '../unsaved'

/** One deal: who it's with, what it's worth, and the buttons that move it along the pipeline. */
export default function DealDetail({ me }: { me: User }) {
  const { ref = '' } = useParams()
  const [deal, setDeal] = useState<DealRecord | null>(null)
  const [setup, setSetup] = useState<DealStageList | null>(null)
  const [activity, setActivity] = useState<Activity[]>([])
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const rules = useFields('deals', deal?.stage.kind)
  const unsaved = useUnsaved(deal?.id, deal?.updatedAt, reload)

  useEffect(() => {
    let current = true
    const path = `/deals/${encodeURIComponent(ref)}`
    Promise.all([api<DealRecord>(path), api<Activity[]>(`${path}/activity`), api<DealStageList>('/deal-stages')])
      .then(([d, log, stages]) => {
        if (!current) return
        setError('')
        setDeal(d)
        setActivity(log)
        setSetup(stages)
      })
      .catch((e) => current && setError(e instanceof ApiError && e.status !== 500 ? 'Deal not found' : 'Could not load the deal'))
    return () => {
      current = false
    }
  }, [ref, version])
  useEffect(() => {
    if (deal) recordVisit({ path: `/crm/deals/${deal.number}`, label: deal.title, meta: deal.number })
  }, [deal])

  if (error)
    return (
      <section>
        <ErrorLine>{error}</ErrorLine>
        <Link to="/crm/deals">Back to deals</Link>
      </section>
    )
  if (!deal || !setup || (ref.toUpperCase() !== deal.number && ref !== deal.id)) return <Loading />

  return (
    <section className="detail">
      <RecordHeader
        back={{ to: '/crm/deals', label: 'Deals' }}
        number={deal.number}
        title={deal.title}
        badges={
          <>
            <DealStageName stage={deal.stage} />
            {deal.stage.kind === 'open' && <span className="muted">{deal.stage.probability}% chance of winning</span>}
            {deal.closedAt && <span className="muted">{formatDate(deal.closedAt)}</span>}
          </>
        }
      />
      <div className="detail-grid">
        <article>
          {deal.canEdit && <Moves key={`${deal.id}:${deal.stage.id}`} deal={deal} setup={setup} saveFirst={unsaved.saveFirst} onMoved={reload} />}
          <dl className="facts plan-facts">
            {rules.show('value') && <Fact label="Value" value={deal.value === null ? 'Not set' : money(deal.value, deal.currency)} />}
            {rules.show('close') && (
              <div>
                <dt>Expected close</dt>
                <dd>
                  <CloseDate deal={deal} />
                </dd>
              </div>
            )}
            <UserFact me={me} label="Owner" user={deal.owner} none="Nobody" />
            {deal.company && (
              <div>
                <dt>Company</dt>
                <dd>
                  <Link to={`/crm/companies/${deal.company.number}`}>{deal.company.name}</Link>
                </dd>
              </div>
            )}
            {deal.contact && (
              <div>
                <dt>Contact</dt>
                <dd>{can(me, 'contacts', 'read') ? <Link to={`/crm/contacts/${deal.contact.id}`}>{deal.contact.name}</Link> : deal.contact.name}</dd>
              </div>
            )}
            {deal.lostReason && <Fact label="Lost because" value={deal.lostReason} />}
          </dl>
          {rules.show('description') && deal.description && <p className="prewrap">{deal.description}</p>}
          {!deal.canEdit && <CustomFacts fields={rules.custom} values={deal.custom} />}
          <Timeline key={`${deal.id}:${deal.owner?.id}`} me={me} about={{ deal: deal.number, companyNumber: deal.company?.number, withContact: deal.contact }} canAdd={deal.canEdit} />
          <CustomerDocuments me={me} query={{ deal: deal.number }} />
          <History activity={activity} describe={(a) => describe(a, deal.currency)} />
        </article>
        <aside>
          {deal.canEdit && <EditPanel key={unsaved.key} me={me} deal={deal} unsaved={unsaved} onSaved={reload} />}
          <dl className="facts">
            <Fact label="Added" value={formatDate(deal.createdAt)} />
            <Fact label="Updated" value={formatDate(deal.updatedAt)} />
          </dl>
        </aside>
      </div>
    </section>
  )
}

/** The next stage, and each way it can end, as buttons; any other open stage from a menu. */
function Moves({ deal, setup, saveFirst, onMoved }: { deal: DealRecord; setup: DealStageList; saveFirst: () => Promise<void>; onMoved: () => void }) {
  const { busy, error, run } = useRun(onMoved, 'Could not move the deal. Try again.')
  const move = async (stageId: string, lostReason?: string) => {
    await saveFirst()
    await api(`/deals/${deal.number}`, { method: 'PATCH', body: { stageId, lostReason } })
  }
  const others = setup.stages.filter((s) => s.id !== deal.stage.id)
  const open = others.filter((s) => s.kind === 'open')
  const next = deal.stage.kind === 'open' ? open.find((s) => s.position > deal.stage.position) : undefined
  const ends = others.filter((s) => s.kind !== 'open')
  const buttons = [...(next ? [next] : []), ...ends]
  const rest = open.filter((s) => s !== next)
  const nameOf = (id: string) => setup.stages.find((s) => s.id === id)!
  return (
    <>
      <StatusActions
        moves={buttons.map((s) => ({ to: s.id, requires: s.kind === 'lost' ? 'reason' : undefined }))}
        label={(id) => (nameOf(id).kind === 'open' ? `Move to ${nameOf(id).name}` : `Mark as ${nameOf(id).name}`)}
        prompt={() => 'Why was it lost?'}
        primary={next ? [next.id] : []}
        onMove={async (id, note) => {
          await move(id, note)
          onMoved()
        }}
      >
        {rest.length > 0 && (
          <select aria-label="Move to another stage" value="" disabled={busy} onChange={(e) => e.target.value && void run(() => move(e.target.value))}>
            <option value="">{deal.stage.kind === 'open' ? 'Another stage…' : 'Open it again in…'}</option>
            {rest.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </StatusActions>
      <ErrorLine>{error}</ErrorLine>
    </>
  )
}

function EditPanel({ me, deal, unsaved, onSaved }: { me: User; deal: DealRecord; unsaved: Unsaved; onSaved: () => void }) {
  const rules = useFields('deals', deal.stage.kind)
  const { busy, error, run } = useRun(onSaved)
  const write = async (form: HTMLFormElement) => {
    await api(`/deals/${deal.number}`, { method: 'PATCH', body: await readDealForm(new FormData(form), rules.custom) })
    unsaved.clear()
  }
  useWrite(unsaved, write)
  return (
    <form
      className="edit"
      onChange={(e) => unsaved.mark(e.currentTarget)}
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const form = e.currentTarget
        void run(() => write(form))
      }}
    >
      <DealFields me={me} deal={deal} show={rules.show} required={rules.required} custom={rules.custom} />
      <ErrorLine>{error}</ErrorLine>
      <button type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save'}
      </button>
    </form>
  )
}

const LABELS = { title: 'title', company: 'company', contact: 'contact', stage: 'stage', value: 'value', expectedClose: 'expected close', owner: 'owner', lostReason: 'the reason it was lost', description: 'description' }

function describe(a: Activity, currency: string): string {
  const c = { ...a.changes }
  if (a.action === 'created') return `added the deal${c.stage ? ` in ${String(c.stage.to)}` : ''}${c.owner ? ` for ${String(c.owner.to)}` : ''}`
  const each = (key: string, words: (x: string) => string) => {
    const say = (x: unknown) => (typeof x === 'string' && x ? words(x) : x)
    if (c[key]) c[key] = { from: say(c[key].from), to: say(c[key].to) }
  }
  each('value', (v) => money(v, currency))
  each('expectedClose', dayText)
  const { stage, lostReason, ...rest } = c
  // A move is the news: said on its own, with why when it was lost.
  const said = [
    stage && `moved it from ${String(stage.from)} to ${String(stage.to)}${lostReason?.to ? `: ${String(lostReason.to)}` : ''}`,
    Object.keys(rest).length > 0 && describeEdit({ ...a, changes: rest }, LABELS, ['description']),
    !stage && lostReason && describeEdit({ ...a, changes: { lostReason } }, LABELS),
  ]
  return said.filter(Boolean).join(', ') || 'changed the deal'
}
