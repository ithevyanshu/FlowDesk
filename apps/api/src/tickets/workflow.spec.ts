import type { TicketStatus } from '../database/schema.js';
import type { User } from '../users/user.js';
import { availableTransitions, checkTransition } from './workflow.js';

const user = (id: string, roles: User['roles']): User => ({ id, email: `${id}@x.io`, name: id, orgId: 'org', emailVerified: true, roles });
const agent = user('agent', ['agent']);
const requester = user('req', ['requester']);
const other = user('other', ['requester']);
const ticket = (status: TicketStatus) => ({ status, requesterId: requester.id });

describe('ticket workflow', () => {
  it('lets agents start, hold, resume and resolve', () => {
    expect(checkTransition(agent, ticket('assigned'), 'in_progress')).toMatchObject({ ok: true });
    expect(checkTransition(agent, ticket('in_progress'), 'on_hold', 'Waiting for vendor')).toMatchObject({ ok: true });
    expect(checkTransition(agent, ticket('on_hold'), 'in_progress')).toMatchObject({ ok: true });
    expect(checkTransition(agent, ticket('in_progress'), 'resolved', 'Replaced cable')).toMatchObject({ ok: true });
  });

  it('requires a reason to hold, a note to resolve and a comment to reopen', () => {
    expect(checkTransition(agent, ticket('in_progress'), 'on_hold', '  ')).toEqual({ ok: false, reason: 'note_required' });
    expect(checkTransition(agent, ticket('in_progress'), 'resolved')).toEqual({ ok: false, reason: 'note_required' });
    expect(checkTransition(requester, ticket('resolved'), 'in_progress')).toEqual({ ok: false, reason: 'note_required' });
  });

  it('lets only the requester close or reopen a resolved ticket', () => {
    expect(checkTransition(requester, ticket('resolved'), 'closed')).toMatchObject({ ok: true });
    expect(checkTransition(requester, ticket('resolved'), 'in_progress', 'Still broken')).toMatchObject({ ok: true });
    expect(checkTransition(other, ticket('resolved'), 'closed')).toEqual({ ok: false, reason: 'forbidden' });
    expect(checkTransition(agent, ticket('resolved'), 'closed')).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('refuses changes the workflow does not have', () => {
    expect(checkTransition(agent, ticket('new'), 'resolved', 'x')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkTransition(agent, ticket('closed'), 'in_progress')).toEqual({ ok: false, reason: 'invalid' });
    expect(checkTransition(requester, ticket('assigned'), 'in_progress')).toEqual({ ok: false, reason: 'forbidden' });
  });

  it('lists the changes available to each user', () => {
    expect(availableTransitions(agent, ticket('in_progress'))).toEqual([
      { to: 'on_hold', requires: 'reason' },
      { to: 'resolved', requires: 'resolution' },
    ]);
    expect(availableTransitions(requester, ticket('in_progress'))).toEqual([]);
    expect(availableTransitions(requester, ticket('resolved')).map((t) => t.to)).toEqual(['closed', 'in_progress']);
    expect(availableTransitions(agent, ticket('closed'))).toEqual([]);
  });
});
