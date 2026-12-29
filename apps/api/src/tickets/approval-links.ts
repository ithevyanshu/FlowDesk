import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** How long the buttons in an approval email work. */
export const LINK_DAYS = 7;

export interface ApprovalLink {
  approvalId: string;
  approverId: string;
  decision: 'approve' | 'reject';
  expiresAt: Date;
}

/** What a link decides. Each has its own key, so one kind's link is nothing to the other. */
export type LinkPurpose = 'approval' | 'leave';

/** A key of its own, made from SECRETS_KEY. None when the server has no SECRETS_KEY: emails then have no buttons. */
function key(purpose: LinkPurpose) {
  const raw = Buffer.from(process.env.SECRETS_KEY ?? '', 'base64');
  return raw.length === 32 ? createHash('sha256').update(`flowdesk-${purpose}-link\0`).update(raw).digest() : null;
}

const BODY = 16 + 16 + 1 + 4;
const SIGNATURE = 32;
const uuidBytes = (id: string) => Buffer.from(id.replaceAll('-', ''), 'hex');
const toUuid = (b: Buffer) => b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

/** The token in an email's button: who may decide what, one way only, until when, signed. Null without SECRETS_KEY. */
export function signApprovalLink({ approvalId, approverId, decision, expiresAt }: ApprovalLink, purpose: LinkPurpose = 'approval'): string | null {
  const secret = key(purpose);
  if (!secret) return null;
  const tail = Buffer.alloc(5);
  tail.writeUInt8(decision === 'approve' ? 1 : 0);
  tail.writeUInt32BE(Math.floor(expiresAt.getTime() / 1000), 1);
  const body = Buffer.concat([uuidBytes(approvalId), uuidBytes(approverId), tail]);
  return Buffer.concat([body, createHmac('sha256', secret).update(body).digest()]).toString('base64url');
}

/** What a token says, or null when FlowDesk didn't sign it. Expiry is the caller's to check. */
export function readApprovalLink(token: string, purpose: LinkPurpose = 'approval'): ApprovalLink | null {
  const secret = key(purpose);
  const bytes = Buffer.from(token, 'base64url');
  if (!secret || bytes.length !== BODY + SIGNATURE) return null;
  const body = bytes.subarray(0, BODY);
  if (!timingSafeEqual(bytes.subarray(BODY), createHmac('sha256', secret).update(body).digest())) return null;
  return {
    approvalId: toUuid(body.subarray(0, 16)),
    approverId: toUuid(body.subarray(16, 32)),
    decision: body.readUInt8(32) === 1 ? 'approve' : 'reject',
    expiresAt: new Date(body.readUInt32BE(33) * 1000),
  };
}
