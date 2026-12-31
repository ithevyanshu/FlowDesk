import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import type { Account } from '../../hr'
import { ListTable, type Column } from '../../ListTable'
import { Notice, RecordHeader } from '../../Record'
import { ErrorLine, Loading, useRun } from '../../RecordParts'

/** Employee records for people who can sign in here and have none yet. */
export default function PeopleFromAccounts() {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [failed, setFailed] = useState('')
  const [notice, setNotice] = useState('')
  const load = useCallback(() => {
    api<Account[]>('/hr/accounts')
      .then((all) => {
        setAccounts(all.filter((a) => !a.employee))
        setPicked(new Set())
      })
      .catch(() => setFailed('Could not load the accounts. Reload the page to try again.'))
  }, [])
  useEffect(load, [load])
  const { busy, error, run } = useRun(load, 'Could not add the records')
  const all = !!accounts?.length && picked.size === accounts.length
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const add = () => {
    setNotice('')
    void run(async () => {
      const { created, linked } = await api<{ created: number; linked: number }>('/hr/employees/from-accounts', { body: { userIds: [...picked] } })
      setNotice([created && `Added ${created} ${created === 1 ? 'record' : 'records'}.`, linked && `Linked ${linked} ${linked === 1 ? 'account' : 'accounts'} to a record that had the same work email.`].filter(Boolean).join(' '))
    })
  }
  const columns: Column<Account>[] = [
    { key: 'pick', label: 'Choose', action: true, render: (a) => <input type="checkbox" aria-label={`Choose ${a.name}`} checked={picked.has(a.id)} onChange={() => toggle(a.id)} /> },
    { key: 'name', label: 'Name', render: (a) => a.name },
    { key: 'email', label: 'Email', render: (a) => a.email },
  ]
  return (
    <section>
      <RecordHeader
        back={{ to: '/hr/people', label: 'People' }}
        title="Add from accounts"
        meta="People who can sign in here and have no employee record. Each gets one with their name and email. If a record has that work email already, their account is linked to it."
        actions={
          <button type="button" disabled={busy || !picked.size} onClick={add}>
            {busy ? 'Adding…' : picked.size ? `Add ${picked.size} ${picked.size === 1 ? 'person' : 'people'}` : 'Add people'}
          </button>
        }
      />
      <Notice error={error} notice={notice} />
      <ErrorLine>{failed}</ErrorLine>
      {!accounts && !failed && <Loading />}
      {accounts && accounts.length > 0 && (
        <label className="check choose-all">
          <input type="checkbox" checked={all} onChange={() => setPicked(new Set(all ? [] : accounts.map((a) => a.id)))} />
          Choose all {accounts.length}
        </label>
      )}
      {accounts && <ListTable list="accounts-without-record" columns={columns} rows={accounts} rowKey={(a) => a.id} empty="Everyone who can sign in has an employee record." />}
    </section>
  )
}
