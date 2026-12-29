import type { FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Link } from '../nav/Link'
import { useHere } from '../nav/addresses'
import { api } from '../api'
import type { Company } from '../crm'
import { CompanyFields, readCompanyForm } from '../CrmInputs'
import { useFields } from '../fields'
import { Notice, RecordHeader } from '../Record'
import { useRun } from '../RecordParts'

export default function NewCompany() {
  const navigate = useNavigate()
  const here = useHere()
  const rules = useFields('companies', 'prospect')
  const { busy, error, run } = useRun(() => {}, 'Could not add the company')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const body = await readCompanyForm(form, rules.custom)
      void navigate(here(`/crm/companies/${(await api<Company>('/companies', { body })).number}`))
    })
  }
  return (
    <section className="narrow">
      <RecordHeader back={{ to: '/crm/companies', label: 'Companies' }} title="New company" meta="To add many at once, import a file." />
      <form className="form" onSubmit={submit}>
        <CompanyFields show={rules.show} required={rules.required} custom={rules.custom} />
        <Notice error={error} />
        <div className="actions">
          <Link className="button secondary" to="/crm/companies">
            Cancel
          </Link>
          <button type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add company'}
          </button>
        </div>
      </form>
    </section>
  )
}
