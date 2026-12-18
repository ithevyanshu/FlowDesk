// Change status rules, time windows and shared services. Pure functions: no I/O.
import type { ChangeStatus, ChangeType } from '../database/schema.js';

export type ChangeNote = 'reason' | 'result' | 'review';

export interface ChangeTransition {
  to: ChangeStatus;
  requires?: ChangeNote;
}

/** Done with, one way or the other. */
export const CLOSED_CHANGE: readonly ChangeStatus[] = ['closed', 'cancelled'];
/** Until it goes to its board, a change's plan and window can be edited; after, they're what was approved. */
export const PLANNING: readonly ChangeStatus[] = ['new', 'assess'];
/** In these statuses a change's window is taken: others are warned about it. */
export const ON_CALENDAR: readonly ChangeStatus[] = ['new', 'assess', 'authorize', 'scheduled', 'implement', 'review', 'closed'];
export const OCCUPIES: readonly ChangeStatus[] = ['assess', 'authorize', 'scheduled', 'implement'];

/**
 * The moves a person may make. Standard changes follow an approved template, so they go from
 * Assess straight to Scheduled; the others wait in Authorize until their board approves.
 */
export function changeTransitions(type: ChangeType, status: ChangeStatus): ChangeTransition[] {
  const moves: Record<ChangeStatus, ChangeTransition[]> = {
    new: [{ to: 'assess' }],
    assess: [{ to: type === 'standard' ? 'scheduled' : 'authorize' }],
    // Approval moves it on to Scheduled. To change the plan, take it back first.
    authorize: [{ to: 'assess', requires: 'reason' }],
    scheduled: [{ to: 'implement' }, { to: 'assess', requires: 'reason' }],
    implement: [{ to: 'review', requires: 'result' }],
    review: [{ to: 'closed', requires: 'review' }],
    closed: [],
    cancelled: [],
  };
  return [...moves[status], ...(CLOSED_CHANGE.includes(status) ? [] : [{ to: 'cancelled' as const, requires: 'reason' as const }])];
}

export interface Window {
  start: Date;
  end: Date;
}

/** Two windows that share any moment. One ending as the other starts doesn't count. */
export const overlaps = (a: Window, b: Window) => a.start < b.end && b.start < a.end;

/** The services two changes have in common, as the first one spells them. */
export function sharedServices(a: readonly string[], b: readonly string[]) {
  const other = new Set(b.map((s) => s.trim().toLowerCase()));
  return a.filter((s) => other.has(s.trim().toLowerCase()));
}

/** One of each, trimmed: "Email, email " is one service. */
export function cleanServices(services: readonly string[]) {
  const seen = new Map<string, string>();
  for (const s of services.map((x) => x.trim()).filter(Boolean)) if (!seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
  return [...seen.values()];
}

/** What a plan still lacks before it can be approved or scheduled. */
export function missingForApproval(change: { plannedStart: Date | null; plannedEnd: Date | null; implementationPlan: string; backoutPlan: string }) {
  return [
    !change.plannedStart && 'planned start',
    !change.plannedEnd && 'planned end',
    !change.implementationPlan.trim() && 'implementation plan',
    !change.backoutPlan.trim() && 'backout plan',
  ].filter((m): m is string => !!m);
}

/** Whether a board has approved: everyone, or as many as its setting asks (never more than there are). */
export const boardApproved = (approved: number, members: number, needed: number | null) => approved >= Math.min(needed ?? members, members);
