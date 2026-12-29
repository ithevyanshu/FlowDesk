import { Link } from 'react-router'
import { can, type User } from '../api'
import { companyColumns, companyFilterFields, type CompanyListItem } from '../crm'
import { useFields } from '../fields'
import { PagedList } from '../PagedList'

/** The companies the workspace deals with. */
export default function CompaniesList({ me }: { me: User }) {
  const { info } = useFields('companies')
  return (
    <PagedList<CompanyListItem>
      me={me}
      path="/companies"
      list="companies"
      exportTable="companies"
      title="Companies"
      noun={['company', 'companies']}
      views={[
        { label: 'All', query: { status: '' } },
        { label: 'Customers', query: { status: 'customer' } },
        { label: 'Prospects', query: { status: 'prospect' } },
        { label: 'Former customers', query: { status: 'former' } },
      ]}
      queues={[
        { label: 'Every owner', query: { owner: '' } },
        { label: 'Mine', query: { owner: 'me' } },
        { label: 'Without an owner', query: { owner: 'none' } },
      ]}
      placeholder="Search name, number, domain or Sys ID"
      columns={companyColumns(info)}
      filterFields={companyFilterFields(info)}
      related={can(me, 'contacts', 'read') ? [{ to: '/crm/contacts', label: 'Contacts' }] : []}
      actions={
        can(me, 'companies', 'create') && (
          <Link className="button" to="/crm/companies/new">
            New company
          </Link>
        )
      }
      empty="No companies in this view"
    />
  )
}
