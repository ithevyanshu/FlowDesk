import { checkProblemTransition, problemTransitions } from './problem-workflow.js';

describe('problem workflow', () => {
  it('walks new → investigating → known error → resolved → closed', () => {
    expect(checkProblemTransition('new', 'investigating')).toEqual({ ok: true, requires: undefined });
    expect(checkProblemTransition('investigating', 'known_error', 'Restart the service')).toEqual({ ok: true, requires: 'workaround' });
    expect(checkProblemTransition('known_error', 'resolved', 'Patched')).toEqual({ ok: true, requires: 'resolution' });
    expect(checkProblemTransition('resolved', 'closed')).toMatchObject({ ok: true });
  });

  it('refuses shortcuts', () => {
    for (const [from, to] of [['new', 'known_error'], ['new', 'resolved'], ['closed', 'investigating'], ['known_error', 'closed']] as const)
      expect(checkProblemTransition(from, to, 'note')).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('asks for a workaround only when none is written yet', () => {
    expect(checkProblemTransition('investigating', 'known_error')).toEqual({ ok: false, reason: 'note_required', requires: 'workaround' });
    expect(checkProblemTransition('investigating', 'known_error', undefined, true)).toMatchObject({ ok: true });
    expect(problemTransitions('investigating', true).find((t) => t.to === 'known_error')).toEqual({ to: 'known_error', requires: undefined });
  });

  it('asks for a resolution, and for a reason to go back', () => {
    expect(checkProblemTransition('known_error', 'resolved', '  ')).toMatchObject({ ok: false, requires: 'resolution' });
    expect(checkProblemTransition('resolved', 'investigating')).toMatchObject({ ok: false, requires: 'reason' });
  });
});
