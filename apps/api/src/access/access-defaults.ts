import type { AccessLevel, AccessTable, Role } from '../database/schema.js';

/**
 * What each role reaches when an admin hasn't said otherwise: the access FlowDesk shipped with.
 * Read on tickets still means a requester's own tickets and an approver's requests: these
 * levels gate the table, and the per-record rules (TicketPolicy) still apply within it.
 */
export const DEFAULT_ACCESS: Record<AccessTable, Record<Role, AccessLevel>> = {
  incidents: { requester: 'write', approver: 'read', agent: 'write', manager: 'write', admin: 'write' },
  requests: { requester: 'write', approver: 'read', agent: 'write', manager: 'write', admin: 'write' },
  users: { requester: 'none', approver: 'none', agent: 'read', manager: 'read', admin: 'write' },
  groups: { requester: 'none', approver: 'none', agent: 'read', manager: 'read', admin: 'write' },
  categories: { requester: 'read', approver: 'read', agent: 'read', manager: 'read', admin: 'write' },
  catalog: { requester: 'read', approver: 'read', agent: 'read', manager: 'read', admin: 'write' },
  knowledge: { requester: 'read', approver: 'read', agent: 'write', manager: 'write', admin: 'write' },
  reports: { requester: 'none', approver: 'none', agent: 'read', manager: 'read', admin: 'read' },
};

const ALL_READ: Record<Role, AccessLevel> = { requester: 'read', approver: 'read', agent: 'read', manager: 'read', admin: 'read' };

/**
 * The least each role keeps whatever an admin sets, so nobody locks the desk out of itself:
 * admins always manage users, and everyone reads categories and the catalog, which the
 * ticket forms need.
 */
export const FLOOR: Partial<Record<AccessTable, Partial<Record<Role, AccessLevel>>>> = {
  users: { admin: 'write' },
  categories: ALL_READ,
  catalog: ALL_READ,
};

export const RANK: Record<AccessLevel, number> = { none: 0, read: 1, write: 2 };
