import type { FormEvent } from 'react'
import { useGo } from '../../nav/addresses'
import { Link } from '../../nav/Link'
import { api } from '../../api'
import type { Employee } from '../../hr'
import { Notice, RecordHeader } from '../../Record'
import { useRun } from '../../RecordParts'
import { EmployeeFields, readEmployeeForm } from './EmployeeFields'

export default function NewEmployee() {
  const go = useGo()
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
      <RecordHeader back={{ to: '/hr/people', label: 'People' }} title="Add employee" meta="Private details, such as a bank account, are added on their page afterwards." related={[{ to: '/hr/people/import', label: 'Import many from a file' }]} />
      <form className="form" onSubmit={submit}>
        <EmployeeFields />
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
    </section>
  )
}
