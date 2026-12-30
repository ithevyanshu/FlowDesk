import type { User } from '../api'
import { RecordHeader } from '../Record'
import ImportUsers from './ImportUsers'

/** Many accounts at once from a CSV file: its own page, reached from the user list. */
export default function UsersImport({ me }: { me: User }) {
  return (
    <section className="narrow-wide">
      <RecordHeader back={{ to: '/users', label: 'Users' }} title="Import users" related={[{ to: '/users/new', label: 'Add one user' }, { to: '/groups', label: 'Groups' }]} />
      <ImportUsers me={me} onImported={() => {}} />
    </section>
  )
}
