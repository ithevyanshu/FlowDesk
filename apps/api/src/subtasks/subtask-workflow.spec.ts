import { describe, expect, it } from 'vitest';
import { checkSubtaskTransition, subtaskTransitions } from './subtask-workflow.js';

describe('subtask workflow', () => {
  it('works a subtask from open to complete', () => {
    expect(subtaskTransitions('open', true).map((t) => t.to)).toEqual(['in_progress', 'cancelled']);
    expect(subtaskTransitions('in_progress', true).map((t) => t.to)).toEqual(['on_hold', 'complete', 'cancelled']);
  });

  it('asks what was done to complete, and why to cancel or hold', () => {
    expect(checkSubtaskTransition('in_progress', 'complete', true)).toEqual({ ok: false, reason: 'note_required' });
    expect(checkSubtaskTransition('open', 'cancelled', true, ' ')).toEqual({ ok: false, reason: 'note_required' });
    expect(checkSubtaskTransition('in_progress', 'complete', true, 'Laptop ordered')).toMatchObject({ ok: true });
  });

  it('reopens only while the parent is still being worked', () => {
    expect(subtaskTransitions('complete', true).map((t) => t.to)).toEqual(['in_progress']);
    expect(subtaskTransitions('complete', false)).toEqual([]);
    expect(checkSubtaskTransition('complete', 'in_progress', false, 'Wrong model')).toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses moves the workflow doesn’t have', () => {
    expect(checkSubtaskTransition('open', 'complete', true, 'done')).toEqual({ ok: false, reason: 'invalid' });
  });
});
