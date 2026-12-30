import { createHash } from 'node:crypto';
import type { TwoStepRule } from '../database/schema.js';
import { hasRole, isCustomer, type User } from '../users/user.js';

/**
 * What seals the authenticators' secrets: a key of its own, made from SECRETS_KEY. None when the
 * server has no SECRETS_KEY, and then nobody can turn two-step sign-in on.
 */
export function twoStepKey() {
  const raw = Buffer.from(process.env.SECRETS_KEY ?? '', 'base64');
  return raw.length === 32 ? createHash('sha256').update('flowdesk-two-step\0').update(raw).digest() : null;
}

/** Whether a workspace's rule asks this person for a second step. Customers are never asked. */
export function asksTwoStep(rule: TwoStepRule | undefined, user: Pick<User, 'roles'>) {
  if (!rule || rule === 'optional' || isCustomer(user)) return false;
  return rule === 'everyone' || hasRole(user, 'admin', 'manager', 'hr', 'people_admin');
}
