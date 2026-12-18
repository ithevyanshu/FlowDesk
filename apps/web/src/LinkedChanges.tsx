import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, type User } from './api'
import { changeState } from './changes'
import { LinkedRecords, type LinkedRecord } from './RecordParts'

/** The changes a ticket or problem is linked to, with a way to link or raise one. */
export function LinkedChanges({ record, user }: { record: string; user: User }) {
  const [data, setData] = useState<{ items: LinkedRecord[]; canLink: boolean } | null>(null)
  const load = useCallback(
    () =>
      api<{ items: LinkedRecord[]; canLink: boolean }>(`/changes/linked/${record}`)
        .then(setData)
        .catch(() => setData(null)),
    [record],
  )
  useEffect(() => void load(), [load])
  if (!data) return null
  return (
    <LinkedRecords
      id="changes-title"
      title="Changes"
      items={data.items}
      to={(c) => `/changes/${c.number}`}
      state={changeState}
      empty="No changes linked."
      addLabel="Link change"
      numberHint="CHG0001001"
      onAdd={data.canLink ? (number) => api(`/changes/${encodeURIComponent(number)}/links`, { body: { record } }).then(load) : undefined}
      onRemove={data.canLink ? (c) => api(`/changes/${c.number}/links/${record}`, { method: 'DELETE' }).then(load) : undefined}
    >
      {data.canLink && can(user, 'changes', 'create') && (
        <Link className="button secondary small" to={`/changes/new?for=${record}`}>
          New change
        </Link>
      )}
    </LinkedRecords>
  )
}
