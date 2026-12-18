import { boardApproved, changeTransitions, cleanServices, missingForApproval, overlaps, sharedServices } from './change-workflow.js';

const at = (h: number) => new Date(Date.UTC(2026, 0, 5, h));

describe('change workflow', () => {
  it('sends normal and emergency changes to their board, and standard ones straight on', () => {
    expect(changeTransitions('normal', 'assess')[0]).toEqual({ to: 'authorize' });
    expect(changeTransitions('emergency', 'assess')[0]).toEqual({ to: 'authorize' });
    expect(changeTransitions('standard', 'assess')[0]).toEqual({ to: 'scheduled' });
  });

  it('never lets a person move a change out of Authorize themselves, except back or out', () => {
    expect(changeTransitions('normal', 'authorize').map((t) => t.to)).toEqual(['assess', 'cancelled']);
  });

  it('can be cancelled from any open status, with a reason', () => {
    for (const s of ['new', 'assess', 'authorize', 'scheduled', 'implement', 'review'] as const)
      expect(changeTransitions('normal', s)).toContainEqual({ to: 'cancelled', requires: 'reason' });
    expect(changeTransitions('normal', 'closed')).toEqual([]);
    expect(changeTransitions('normal', 'cancelled')).toEqual([]);
  });

  it('knows overlapping windows; touching ones are fine', () => {
    expect(overlaps({ start: at(1), end: at(3) }, { start: at(2), end: at(4) })).toBe(true);
    expect(overlaps({ start: at(1), end: at(9) }, { start: at(2), end: at(4) })).toBe(true);
    expect(overlaps({ start: at(1), end: at(2) }, { start: at(2), end: at(4) })).toBe(false);
  });

  it('matches services whatever their case', () => {
    expect(cleanServices([' Email', 'email ', '', 'VPN'])).toEqual(['Email', 'VPN']);
    expect(sharedServices(['Email', 'VPN'], ['email', 'Wi-Fi'])).toEqual(['Email']);
  });

  it('says what a plan lacks', () => {
    expect(missingForApproval({ plannedStart: null, plannedEnd: at(2), implementationPlan: ' ', backoutPlan: 'Undo' })).toEqual(['planned start', 'implementation plan']);
  });

  it('counts a board: everyone, or the number set', () => {
    expect(boardApproved(2, 3, null)).toBe(false);
    expect(boardApproved(3, 3, null)).toBe(true);
    expect(boardApproved(1, 3, 1)).toBe(true);
    expect(boardApproved(2, 2, 5)).toBe(true);
  });
});
