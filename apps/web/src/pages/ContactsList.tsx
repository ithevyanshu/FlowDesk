import { Link } from 'react-router'
import { can, type User } from '../api'
import { contactColumns, contactFilterFields, type ContactListItem } from '../crm'
import { useFields } from '../fields'
import { PagedList } from '../PagedList'

/** The people at the companies the workspace deals with. */
export default function ContactsList({ me }: { me: User }) {
  const { info } = useFields('contacts')
  return (
    <PagedList<ContactListItem>
      me={me}
      path="/contacts"
      list="contacts"
      exportTable="contacts"
      title="Contacts"
      noun={['contact', 'contacts']}
      views={[
        { label: 'Current', query: { active: 'true' } },
        { label: 'Have left', query: { active: 'false' } },
        { label: 'All', query: { active: '' } },
      ]}
      queues={[
        { label: 'Every company', query: { company: '' } },
        { label: 'Without a company', query: { company: 'none' } },
      ]}
      placeholder="Search name, email, phone, company or Sys ID"
      columns={contactColumns(info)}
      filterFields={contactFilterFields(info)}
      related={can(me, 'companies', 'read') ? [{ to: '/crm/companies', label: 'Companies' }] : []}
      actions={
        can(me, 'contacts', 'create') && (
          <Link className="button" to="/crm/contacts/new">
            New contact
          </Link>
        )
      }
      empty="No contacts in this view"
    />
  )
}
