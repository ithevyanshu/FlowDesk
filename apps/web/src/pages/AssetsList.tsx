import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api, can, type User } from '../api'
import { assetColumns, assetFilterFields, assetLinks, type AssetClass, type AssetListItem } from '../assets'
import { useFields } from '../fields'
import { PagedList } from '../PagedList'

/** Everything the desk looks after: devices, servers, applications and services. */
export default function AssetsList({ me }: { me: User }) {
  const { info } = useFields('assets')
  const [classes, setClasses] = useState<AssetClass[]>([])
  useEffect(() => {
    api<AssetClass[]>('/asset-classes').then(setClasses).catch(() => {})
  }, [])
  return (
    <PagedList<AssetListItem>
      path="/assets"
      list="assets"
      exportTable="assets"
      title="Assets"
      noun={['asset', 'assets']}
      views={[
        { label: 'In use', query: { status: 'in_use' } },
        { label: 'In stock', query: { status: 'in_stock' } },
        { label: 'Retired', query: { status: 'retired' } },
        { label: 'All', query: { status: '' } },
      ]}
      queues={[
        { label: 'All classes', query: { class: '', group: '' } },
        { label: 'Supported by my groups', query: { class: '', group: 'mine' } },
        ...classes.map((c) => ({ label: c.name, query: { class: c.id, group: '' } })),
      ]}
      placeholder="Search tag, name, serial or Sys ID"
      columns={assetColumns(me, info)}
      filterFields={assetFilterFields(me, info)}
      related={assetLinks(me)}
      actions={(query) => (
        <>
          <Link className="button secondary" to={`/assets/labels?${query}`}>
            Print labels
          </Link>
          {can(me, 'assets', 'create') && (
            <Link className="button" to="/assets/new">
              New asset
            </Link>
          )}
        </>
      )}
      empty="No assets in this view"
    />
  )
}
