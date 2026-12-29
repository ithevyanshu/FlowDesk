import { useEffect, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Link } from '../nav/Link'
import { useHere } from '../nav/addresses'
import { api, type User } from '../api'
import type { Company } from '../crm'
import { DealFields, readDealForm } from '../DealInputs'
import type { DealRecord, DealStageList } from '../deals'
import { useFields } from '../fields'
import { Notice, RecordHeader } from '../Record'
import { useRun } from '../RecordParts'

/** Adds a deal; `?company=ACC0001001` starts with its company filled in. */
export default function NewDeal({ me }: { me: User }) {
  const navigate = useNavigate()
  const here = useHere()
  const [params] = useSearchParams()
  const from = params.get('company')
  const [ready, setReady] = useState<{ setup: DealStageList; company?: Company } | null>(null)
  const rules = useFields('deals', 'open')
  const { busy, error, setError, run } = useRun(() => {}, 'Could not add the deal')
  useEffect(() => {
    let current = true
    Promise.all([api<DealStageList>('/deal-stages'), from ? api<Company>(`/companies/${encodeURIComponent(from)}`).catch(() => undefined) : undefined])
      .then(([setup, company]) => current && setReady({ setup, company }))
      .catch(() => current && setError('Could not load the stages. Reload the page to try again.'))
    return () => {
      current = false
    }
  }, [from, setError])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const made = await api<DealRecord>('/deals', { body: await readDealForm(form, rules.custom) })
      void navigate(here(`/crm/deals/${made.number}`))
    })
  }
  const back = ready?.company ? { to: `/crm/companies/${ready.company.number}`, label: ready.company.name } : { to: '/crm/deals', label: 'Deals' }
  return (
    <section className="narrow">
      <RecordHeader back={back} title="New deal" />
      {!ready ? (
        error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>
      ) : (
        <form className="form" onSubmit={submit}>
          <DealFields me={me} company={ready.company} setup={ready.setup} show={rules.show} required={rules.required} custom={rules.custom} />
          <Notice error={error} />
          <div className="actions">
            <Link className="button secondary" to={back.to}>
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {busy ? 'Adding…' : 'Add deal'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
