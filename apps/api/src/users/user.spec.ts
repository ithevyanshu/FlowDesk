import { hasRole, isStaff, type User } from './user.js';

const user = (roles: User['roles']): User => ({ id: '1', email: 'a@b.c', name: 'A', orgId: 'org', emailVerified: true, roles });

describe('roles', () => {
  it('hasRole matches any of the given roles', () => {
    expect(hasRole(user(['requester', 'approver']), 'approver')).toBe(true);
    expect(hasRole(user(['requester']), 'agent', 'admin')).toBe(false);
    expect(hasRole(null, 'requester')).toBe(false);
  });

  it('treats agents, managers and admins as staff', () => {
    expect(isStaff(user(['agent']))).toBe(true);
    expect(isStaff(user(['manager']))).toBe(true);
    expect(isStaff(user(['requester', 'approver']))).toBe(false);
  });
});
