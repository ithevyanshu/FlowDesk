import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { useGo } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import type { Account, Employee } from '../../hr'
import { Notice, RecordHeader } from '../../Record'
import { Loading, useRun } from '../../RecordParts'
import { EmployeeFields, readEmployeeForm } from './EmployeeFields'

export default function NewEmployee() {
  const go = useGo()
  // From someone's account page: the record starts with their name and email.
  const id = useSearchParams()[0].get('account')
  const [account, setAccount] = useState<Account | null>()
  useEffect(() => {
    if (!id) return
    api<Account[]>('/hr/accounts')
      .then((all) => setAccount(all.find((a) => a.id === id && !a.employee) ?? null))
      .catch(() => setAccount(null))
  }, [id])
  const { busy, error, run } = useRun(() => {}, 'Could not add the employee')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const made = await api<Employee>('/hr/employees', { body: await readEmployeeForm(form) })
      void go(`/hr/people/${made.number}`)
    })
  }
  return (
    <section className="narrow">
      <RecordHeader back={{ to: '/hr/people', label: 'People' }} title="Add employee" meta="Private details, such as a bank account, are added on their page afterwards." related={[{ to: '/hr/people/from-accounts', label: 'Add from accounts' }, { to: '/hr/people/import', label: 'Import many from a file' }]} />
      {id && account === undefined ? (
        <Loading />
      ) : (
      <form className="form" onSubmit={submit}>
        <EmployeeFields account={account ?? undefined} />
        <Notice error={error} />
        <div className="actions">
          <Link className="button secondary" to="/hr/people">
            Cancel
          </Link>
          <button type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add employee'}
          </button>
        </div>
      </form>
      )}
    </section>
  )
}
