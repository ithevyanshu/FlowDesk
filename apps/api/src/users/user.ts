import type { Availability, Role } from '../database/schema.js';

export type { Availability, Role };

/** The signed-in user as the rest of the app sees it: never carries the password hash. */
export interface User {
  id: string;
  /** The workspace they belong to: everything they see is its. */
  orgId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  roles: Role[];
  /** The password was set by an admin; the web app asks for a new one before anything else. */
  passwordChangeRequired?: boolean;
  /** Whether the desk should send work to them now; they set it themselves. */
  availability?: Availability;
}

export const hasRole = (user: Pick<User, 'roles'> | null | undefined, ...roles: Role[]) =>
  !!user && roles.some((role) => user.roles.includes(role));

/** Someone from outside, signed in to the portal: see access/customer-access.ts for what that lets them do. */
export const isCustomer = (user: Pick<User, 'roles'> | null | undefined) => hasRole(user, 'customer');

/** Agents, managers and admins work tickets. */
export const isStaff = (user: Pick<User, 'roles'> | null | undefined) => hasRole(user, 'agent', 'manager', 'admin');
