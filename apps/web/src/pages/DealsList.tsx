import { Link } from 'react-router'
import { can, isStaff, type User } from '../api'
import { dealColumns, dealFilterFields, type Deal } from '../deals'
import { useFields } from '../fields'
import { PagedList } from '../PagedList'

/** The deals this person may see: their own, or for managers everyone's. */
export default function DealsList({ me }: { me: User }) {
  const { info } = useFields('deals')
  return (
    <PagedList<Deal>
      me={me}
      path="/deals"
      list="deals"
      exportTable="deals"
      title="Deals"
      noun={['deal', 'deals']}
      views={[
        { label: 'Open', query: { kind: 'open', quiet: '' } },
        { label: 'Gone quiet', query: { kind: 'open', quiet: 'true' } },
        { label: 'Won', query: { kind: 'won', quiet: '' } },
        { label: 'Lost', query: { kind: 'lost', quiet: '' } },
        { label: 'All', query: { kind: '', quiet: '' } },
      ]}
      queues={
        isStaff(me)
          ? [
              { label: 'Every owner', query: { owner: '' } },
              { label: 'Mine', query: { owner: 'me' } },
              { label: 'Without an owner', query: { owner: 'none' } },
            ]
          : undefined
      }
      placeholder="Search title, number, company or Sys ID"
      columns={dealColumns(info)}
      filterFields={dealFilterFields(info)}
      related={[
        { to: '/crm/pipeline', label: 'Pipeline' },
        ...(can(me, 'companies', 'read') ? [{ to: '/crm/companies', label: 'Companies' }] : []),
      ]}
      actions={
        can(me, 'deals', 'create') && (
          <Link className="button" to="/crm/deals/new">
            New deal
          </Link>
        )
      }
      empty="No deals in this view"
    />
  )
}
