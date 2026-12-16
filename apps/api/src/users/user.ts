import type { Role } from '../database/schema.js';

export type { Role };

/** The signed-in user as the rest of the app sees it: never carries the password hash. */
export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  roles: Role[];
}

export const hasRole = (user: User | null | undefined, ...roles: Role[]) =>
  !!user && roles.some((role) => user.roles.includes(role));

/** Agents, managers and admins work tickets. */
export const isStaff = (user: User | null | undefined) => hasRole(user, 'agent', 'manager', 'admin');
