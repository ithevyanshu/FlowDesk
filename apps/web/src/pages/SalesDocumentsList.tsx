import { can, seesEveryDeal, type User } from '../api'
import { Link } from '../nav/Link'
import { PagedList } from '../PagedList'
import { documentColumns, documentFilterFields, KINDS, type DocumentKind, type DocumentListItem } from '../salesDocuments'

/** The quotes, or the invoices, this person may see. */
export default function SalesDocumentsList({ me, kind }: { me: User; kind: DocumentKind }) {
  const { path, one, many, title } = KINDS[kind]
  const other = kind === 'quote' ? 'invoice' : 'quote'
  return (
    <PagedList<DocumentListItem>
      path={`/billing/${path}`}
      list={path}
      exportTable={path}
      title={title}
      noun={[one, many]}
      views={
        kind === 'quote'
          ? [
              { label: 'Open', query: { status: 'draft,sent', late: '' } },
              { label: 'Expired', query: { status: '', late: 'true' } },
              { label: 'Accepted', query: { status: 'accepted', late: '' } },
              { label: 'Declined', query: { status: 'declined', late: '' } },
              { label: 'All', query: { status: '', late: '' } },
            ]
          : [
              { label: 'Unpaid', query: { status: 'issued', late: '' } },
              { label: 'Overdue', query: { status: '', late: 'true' } },
              { label: 'Drafts', query: { status: 'draft', late: '' } },
              { label: 'Paid', query: { status: 'paid', late: '' } },
              { label: 'All', query: { status: '', late: '' } },
            ]
      }
      queues={
        seesEveryDeal(me)
          ? [
              { label: 'Every owner', query: { owner: '' } },
              { label: 'Mine', query: { owner: 'me' } },
            ]
          : undefined
      }
      placeholder="Search number, title or company"
      columns={documentColumns(kind)}
      filterFields={documentFilterFields(kind)}
      related={[
        ...(can(me, KINDS[other].path, 'read') ? [{ to: `/crm/${KINDS[other].path}`, label: KINDS[other].title }] : []),
        ...(me.roles.includes('admin') ? [{ to: '/crm/billing-settings', label: 'Billing settings' }] : []),
      ]}
      actions={
        can(me, path, 'create') && (
          <Link className="button" to={`/crm/${path}/new`}>
            New {one}
          </Link>
        )
      }
      empty={`No ${many} in this view`}
    />
  )
}
