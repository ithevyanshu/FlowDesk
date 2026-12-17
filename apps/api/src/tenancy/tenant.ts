import { AsyncLocalStorage } from 'node:async_hooks';
import { eq } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * The workspace the current work belongs to. Every request gets an empty one from
 * TenantMiddleware; the session provider fills it in once it knows who is signed in.
 * Background jobs set it from the record they work on (withOrg).
 */
interface Tenant {
  orgId?: string;
}

const storage = new AsyncLocalStorage<Tenant>();

/** Runs a request with a tenant to fill in later. */
export const runTenant = <T>(fn: () => T) => storage.run({}, fn);

/** Records whose workspace this request is: called once the signed-in user is known. */
export function setOrg(orgId: string) {
  const tenant = storage.getStore();
  if (tenant) tenant.orgId = orgId;
}

/** Runs work for one workspace: jobs, sign-up and tests. */
export const withOrg = <T>(orgId: string, fn: () => T) => storage.run({ orgId }, fn);

/** The current workspace, or undefined before anyone signed in. */
export const currentOrg = () => storage.getStore()?.orgId;

/**
 * The current workspace. Throws when there is none, so a query that forgot its workspace
 * fails loudly instead of reading everyone's rows.
 */
export function orgId(): string {
  const id = storage.getStore()?.orgId;
  if (!id) throw new Error('No organisation for this work: sign in, or run it inside withOrg()');
  return id;
}

/** `column = the current workspace`, for a query's where. */
export const inOrg = (column: AnyPgColumn) => eq(column, orgId());
