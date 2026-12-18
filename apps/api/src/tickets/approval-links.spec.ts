import { randomBytes, randomUUID } from 'node:crypto';
import { readApprovalLink, signApprovalLink } from './approval-links.js';

describe('approval links', () => {
  const link = { approvalId: randomUUID(), approverId: randomUUID(), decision: 'approve' as const, expiresAt: new Date(1_800_000_000_000) };
  beforeEach(() => vi.stubEnv('SECRETS_KEY', randomBytes(32).toString('base64')));
  afterEach(() => vi.unstubAllEnvs());

  it('reads back what it signed', () => {
    expect(readApprovalLink(signApprovalLink(link)!)).toEqual(link);
    expect(readApprovalLink(signApprovalLink({ ...link, decision: 'reject' })!)?.decision).toBe('reject');
  });

  it('refuses any changed byte, another key, and nonsense', () => {
    const bytes = Buffer.from(signApprovalLink(link)!, 'base64url');
    for (let i = 0; i < bytes.length; i++) {
      const changed = Buffer.from(bytes);
      changed[i] ^= 1;
      expect(readApprovalLink(changed.toString('base64url'))).toBeNull();
    }
    expect(readApprovalLink('')).toBeNull();
    vi.stubEnv('SECRETS_KEY', randomBytes(32).toString('base64'));
    expect(readApprovalLink(bytes.toString('base64url'))).toBeNull();
  });

  it('makes none without SECRETS_KEY', () => {
    const token = signApprovalLink(link)!;
    vi.stubEnv('SECRETS_KEY', '');
    expect(signApprovalLink(link)).toBeNull();
    expect(readApprovalLink(token)).toBeNull();
  });
});
