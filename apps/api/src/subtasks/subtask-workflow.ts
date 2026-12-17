// Subtask status rules. Pure functions: no I/O.
import type { SubtaskStatus } from '../database/schema.js';

export type SubtaskNote = 'reason' | 'note';

export interface SubtaskTransition {
  from: SubtaskStatus;
  to: SubtaskStatus;
  /** What the person making the change must write. */
  requires?: SubtaskNote;
}

/** Statuses in which a subtask still holds up its parent. */
export const OPEN_SUBTASK: readonly SubtaskStatus[] = ['open', 'in_progress', 'on_hold'];

export const SUBTASK_TRANSITIONS: readonly SubtaskTransition[] = [
  { from: 'open', to: 'in_progress' },
  { from: 'in_progress', to: 'on_hold', requires: 'reason' },
  { from: 'on_hold', to: 'in_progress' },
  { from: 'in_progress', to: 'complete', requires: 'note' },
  ...OPEN_SUBTASK.map((from): SubtaskTransition => ({ from, to: 'cancelled', requires: 'reason' })),
  // Reopening, while the parent is still being worked.
  { from: 'complete', to: 'in_progress', requires: 'reason' },
  { from: 'cancelled', to: 'in_progress', requires: 'reason' },
];

/** The changes allowed from a status; reopening only while the parent is open. */
export function subtaskTransitions(status: SubtaskStatus, parentOpen: boolean) {
  return SUBTASK_TRANSITIONS.filter((t) => t.from === status && (parentOpen || OPEN_SUBTASK.includes(t.from))).map(({ to, requires }) => ({ to, requires }));
}

export type SubtaskCheck = { ok: true; rule: SubtaskTransition } | { ok: false; reason: 'invalid' | 'note_required' };

export function checkSubtaskTransition(status: SubtaskStatus, to: SubtaskStatus, parentOpen: boolean, note?: string): SubtaskCheck {
  const rule = SUBTASK_TRANSITIONS.find((t) => t.from === status && t.to === to);
  if (!rule || (!parentOpen && !OPEN_SUBTASK.includes(status))) return { ok: false, reason: 'invalid' };
  if (rule.requires && !note?.trim()) return { ok: false, reason: 'note_required' };
  return { ok: true, rule };
}
