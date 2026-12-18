// Problem status rules. Pure functions: no I/O.
import type { ProblemStatus } from '../database/schema.js';

/** What the person making the change must write; `workaround` fills the problem's own field. */
export type ProblemNote = 'workaround' | 'resolution' | 'reason';

export interface ProblemTransition {
  from: ProblemStatus;
  to: ProblemStatus;
  requires?: ProblemNote;
}

/** Statuses in which the cause is still there. */
export const OPEN_PROBLEM: readonly ProblemStatus[] = ['new', 'investigating', 'known_error'];

export const PROBLEM_TRANSITIONS: readonly ProblemTransition[] = [
  { from: 'new', to: 'investigating' },
  { from: 'investigating', to: 'known_error', requires: 'workaround' },
  // The workaround turned out not to be one, or the cause is something else.
  { from: 'known_error', to: 'investigating', requires: 'reason' },
  { from: 'investigating', to: 'resolved', requires: 'resolution' },
  { from: 'known_error', to: 'resolved', requires: 'resolution' },
  { from: 'resolved', to: 'closed' },
  { from: 'resolved', to: 'investigating', requires: 'reason' },
];

/** The changes allowed from a status. A problem that has its workaround written needn't give it again. */
export function problemTransitions(status: ProblemStatus, hasWorkaround = false) {
  return PROBLEM_TRANSITIONS.filter((t) => t.from === status).map(({ to, requires }) => ({ to, requires: requires === 'workaround' && hasWorkaround ? undefined : requires }));
}

export type ProblemCheck = { ok: true; requires?: ProblemNote } | { ok: false; reason: 'invalid' | 'note_required'; requires?: ProblemNote };

export function checkProblemTransition(status: ProblemStatus, to: ProblemStatus, note?: string, hasWorkaround = false): ProblemCheck {
  const rule = problemTransitions(status, hasWorkaround).find((t) => t.to === to);
  if (!rule) return { ok: false, reason: 'invalid' };
  if (rule.requires && !note?.trim()) return { ok: false, reason: 'note_required', requires: rule.requires };
  return { ok: true, requires: rule.requires };
}
