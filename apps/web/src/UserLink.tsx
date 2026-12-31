import { Link } from './nav/Link'
import { can, type User, usesDesk } from './api'

/** Someone with an account, by name: a link to their page for those who can open it, which is at the desk. */
export function UserLink({ me, user, children }: { me: User; user: { id: string; name: string }; children?: React.ReactNode }) {
  const text = children ?? user.name
  return usesDesk(me) && can(me, 'users', 'read') ? <Link to={`/users/${user.id}`}>{text}</Link> : <>{text}</>
}

export function UserFact({ me, label, user, none, children }: { me: User; label: string; user?: { id: string; name: string } | null; none: string; children?: React.ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {user ? (
          <UserLink me={me} user={user}>
            {children}
          </UserLink>
        ) : (
          <span className="muted">{none}</span>
        )}
      </dd>
    </div>
  )
}
