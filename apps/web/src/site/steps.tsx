import type { ReactNode } from 'react'

/** One ticket's way through the desk: what happens at each step, and what it looks like there. */
export const STEPS: { state: string; at: string; what: string; shows: ReactNode }[] = [
  {
    state: 'New',
    at: '09:12',
    what: 'Someone reports it in the portal, or by email to the desk.',
    shows: (
      <>
        <strong>Arjun Mehta</strong>
        <p>It says my account is locked after I changed my password.</p>
      </>
    ),
  },
  {
    state: 'Assigned',
    at: '09:12',
    what: 'Its category routes it to a group’s queue.',
    shows: (
      <dl>
        <dt>Category</dt>
        <dd>Access &amp; Accounts</dd>
        <dt>Group</dt>
        <dd>Service Desk</dd>
      </dl>
    ),
  },
  {
    state: 'In progress',
    at: '09:31',
    what: 'An agent takes it. The SLA clock pauses while it’s on hold.',
    shows: (
      <>
        <strong>Asha Rao</strong>
        <p>I have unlocked the account. Please try again in a few minutes.</p>
        <div className="site-clock">
          <span>First reply</span>
          <span>19 of 30 min</span>
          <i />
        </div>
      </>
    ),
  },
  {
    state: 'Resolved',
    at: '09:46',
    what: 'It closes itself after three days without a reply.',
    shows: (
      <>
        <strong>Solved in 34 minutes</strong>
        <p>The target for a P2 is 8 hours.</p>
      </>
    ),
  },
]
