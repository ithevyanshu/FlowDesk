import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// fdpull_<id of its row, without dashes>_<32 random bytes>
const KEY = /^fdpull_([0-9a-f]{32})_([\w-]{43})$/;

export const hashSecret = (secret: string) => createHash('sha256').update(secret).digest('hex');

export function newPullKey(id: string) {
  const secret = randomBytes(32).toString('base64url');
  return { key: `fdpull_${id.replaceAll('-', '')}_${secret}`, hash: hashSecret(secret) };
}

export function parsePullKey(key: string) {
  const [, id, secret] = KEY.exec(key.trim()) ?? [];
  if (!id) return null;
  return { id: id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'), secret };
}

export const matches = (secret: string, hash: string) => timingSafeEqual(Buffer.from(hashSecret(secret), 'hex'), Buffer.from(hash, 'hex'));
