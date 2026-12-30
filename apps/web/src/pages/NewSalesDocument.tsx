import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { api, ApiError, type User } from '../api'
import type { Company } from '../crm'
import { CustomerFields, readCustomer } from '../CustomerInputs'
import type { DealRecord } from '../deals'
import { useGo } from '../nav/addresses'
import { Link } from '../nav/Link'
import { Notice, RecordHeader } from '../Record'
import { ErrorLine, Loading, useRun } from '../RecordParts'
import { documentPath, KINDS, type DocumentKind, type SalesDocument } from '../salesDocuments'

/** Starts a draft; `?deal=OPP0001001` or `?company=ACC0001001` says who it's for. */
export default function NewSalesDocument({ me, kind }: { me: User; kind: DocumentKind }) {
  const go = useGo()
  const [params] = useSearchParams()
  const [dealRef, companyRef] = [params.get('deal'), params.get('company')]
  const [from, setFrom] = useState<{ deal?: DealRecord; company?: Company } | null>(dealRef || companyRef ? null : {})
  const [failed, setFailed] = useState('')
  const { busy, error, run } = useRun(() => {}, `Could not start the ${kind}`)
  useEffect(() => {
    if (!dealRef && !companyRef) return
    let current = true
    ;(dealRef ? api<DealRecord>(`/deals/${encodeURIComponent(dealRef)}`).then((deal) => ({ deal })) : api<Company>(`/companies/${encodeURIComponent(companyRef!)}`).then((company) => ({ company })))
      .then((found) => current && setFrom(found))
      .catch((e) => current && setFailed(e instanceof ApiError && e.status === 404 ? `There’s no ${dealRef ?? companyRef}.` : 'Could not load who it’s for. Reload the page to try again.'))
    return () => {
      current = false
    }
  }, [dealRef, companyRef])
  const { path, one, title } = KINDS[kind]
  const back = from?.deal ? { to: `/crm/deals/${from.deal.number}`, label: from.deal.title } : from?.company ? { to: `/crm/companies/${from.company.number}`, label: from.company.name } : { to: `/crm/${path}`, label: title }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const made = await api<SalesDocument>(`/billing/${path}`, { body: { title: form.get('title'), ...(await readCustomer(form)), ...(from?.deal && { deal: from.deal.number }) } })
      void go(documentPath(kind, made))
    })
  }
  return (
    <section className="narrow">
      <RecordHeader back={back} title={`New ${one}`} meta="It starts as a draft. You add the lines next." />
      <ErrorLine>{failed}</ErrorLine>
      {!from && !failed && <Loading />}
      {from && (
        <form className="form" onSubmit={submit}>
          <label>
            Title
            <input name="title" required minLength={2} maxLength={200} defaultValue={from.deal?.title} autoFocus />
          </label>
          <CustomerFields me={me} company={from.deal?.company ?? from.company} contact={from.deal?.contact} companyOff={!!from.deal} required />
          <Notice error={error} />
          <div className="actions">
            <Link className="button secondary" to={back.to}>
              Cancel
            </Link>
            <button type="submit" disabled={busy}>
              {busy ? 'Starting…' : `Start the ${one}`}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
