import { checkAccountLimits, checkRolesGiven } from './account-limits.js';
import type { Role, User } from './user.js';

const who = (id: string, ...roles: Role[]) => ({ id, roles }) as User;

describe('What someone who manages people may do to an account', () => {
  const pat = who('pat', 'people_admin');

  it('leaves admins free', () => {
    const admin = who('a', 'admin');
    expect(() => checkAccountLimits(admin, who('b', 'admin'), { roles: ['requester'] })).not.toThrow();
    expect(() => checkRolesGiven(admin, ['admin'])).not.toThrow();
  });

  it('keeps the accounts of people who can do more than them to admins', () => {
    for (const role of ['admin', 'hr', 'manager', 'viewer', 'desk_setup', 'change_manager'] as const) expect(() => checkAccountLimits(pat, who('b', 'requester', role))).toThrow(/Only an admin/);
    expect(() => checkAccountLimits(pat, who('b', 'agent', 'people_admin'), { roles: ['requester'] })).not.toThrow();
    // A manager who manages people handles other managers, and an HR person still not HR.
    const both = who('c', 'people_admin', 'manager', 'hr');
    expect(() => checkAccountLimits(both, who('b', 'manager'), { roles: ['agent'] })).not.toThrow();
    expect(() => checkAccountLimits(both, who('b', 'hr'))).toThrow(/Only an admin/);
  });

  it('lets them give the everyday roles and their own, and nothing above', () => {
    expect(() => checkRolesGiven(pat, ['requester', 'agent', 'approver', 'people_admin'])).not.toThrow();
    for (const role of ['admin', 'hr', 'manager', 'viewer', 'sales_manager'] as const) expect(() => checkRolesGiven(pat, ['requester', role])).toThrow(/Only an admin gives/);
  });

  it('refuses the admin role, and any change to their own', () => {
    expect(() => checkAccountLimits(pat, who('b', 'agent'), { roles: ['admin'] })).toThrow();
    expect(() => checkAccountLimits(pat, pat, { roles: ['people_admin', 'manager'] })).toThrow(/Someone else/);
    expect(() => checkAccountLimits(pat, pat, { roles: ['people_admin'] })).not.toThrow();
  });

  it('lets someone in HR save their own account, whose form leaves HR out', () => {
    const both = who('c', 'people_admin', 'hr');
    expect(() => checkAccountLimits(both, both, { roles: ['people_admin'] })).not.toThrow();
  });
});
