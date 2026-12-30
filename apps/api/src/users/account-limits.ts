import { ForbiddenException } from '@nestjs/common';
import { hasRole, type Role, type User } from './user.js';

/** What anyone who manages people may give. Every other role opens or runs whole modules, so it takes having it. */
export const EVERYDAY_ROLES: Role[] = ['requester', 'agent', 'approver', 'knowledge_editor', 'list_editor', 'sales', 'customer'];
const same = (a: readonly Role[], b: readonly Role[]) => a.length === b.length && a.every((r) => b.includes(r));

/** The roles someone may give: the everyday ones and their own, but never admin, or HR, which only HR gives. */
const mayGive = (actor: User, role: Role) => EVERYDAY_ROLES.includes(role) || (role !== 'admin' && role !== 'hr' && actor.roles.includes(role));

/** Only an admin gives a role that opens more than the giver has, whatever the access rules say. */
export function checkRolesGiven(actor: User, roles: readonly Role[] = []) {
  const beyond = hasRole(actor, 'admin') ? undefined : roles.find((r) => !mayGive(actor, r));
  if (beyond) throw new ForbiddenException(`Only an admin gives the ${beyond.replace('_', ' ')} role`);
}

/**
 * What someone who manages people without being an admin may do to an account. Changing the roles or
 * the password of someone who can do more than them would be a way to act as that person; and nobody
 * gives themselves more. Fixed here, so no access rule opens it.
 */
export function checkAccountLimits(actor: User, target: { id: string; roles: readonly Role[] }, change: { roles?: readonly Role[] } = {}) {
  if (hasRole(actor, 'admin')) return;
  if (target.id !== actor.id && target.roles.some((r) => !mayGive(actor, r))) throw new ForbiddenException('Only an admin changes the account of someone who can do more here than you');
  // The form has no HR role, so someone in HR who saves it hasn't given theirs up.
  const theirs = target.roles.filter((r) => r !== 'hr');
  if (target.id === actor.id && change.roles && !same(change.roles.filter((r) => r !== 'hr'), theirs)) throw new ForbiddenException('Someone else changes your roles');
  checkRolesGiven(actor, change.roles);
}
