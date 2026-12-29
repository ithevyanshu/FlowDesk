import { composeFollowUps } from './follow-up.mail.js';

const one = { kind: 'call' as const, title: 'Ask about the budget', dueDate: '2026-12-29', about: 'OPP0001001 Laptops' };

describe('composeFollowUps', () => {
  it('names a single one in the subject', () => {
    expect(composeFollowUps({ due: [one] })).toEqual({
      subject: 'Follow-up due: Ask about the budget',
      lines: ['This follow-up is due:', 'Call: Ask about the budget, for OPP0001001 Laptops (due 29 Dec 2026)'],
    });
  });

  it('counts several, and leaves the longest lists to the page', () => {
    const { subject, lines } = composeFollowUps({ due: Array.from({ length: 17 }, () => one) });
    expect(subject).toBe('17 follow-ups due');
    expect(lines).toHaveLength(17);
    expect(lines.at(-1)).toBe('And 2 more.');
  });
});
