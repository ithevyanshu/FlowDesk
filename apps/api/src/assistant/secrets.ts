import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';

/**
 * AI provider keys are stored encrypted (AES-256-GCM) with SECRETS_KEY, 32 random bytes in
 * base64 that live in the environment, never in the database. Losing it means entering the
 * keys again; it can't be recovered from the data.
 */
function secretsKey() {
  const raw = process.env.SECRETS_KEY;
  const key = raw ? Buffer.from(raw, 'base64') : undefined;
  if (key?.length !== 32) {
    throw new ServiceUnavailableException('Set SECRETS_KEY (32 random bytes, base64) on the server to store keys and passwords');
  }
  return key;
}

export function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretsKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

/** A file, whole: version, iv, tag and data in one. */
export function encryptBytes(plain: Buffer) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretsKey(), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), data]);
}

export function decryptBytes(stored: Buffer) {
  if (stored[0] !== 1 || stored.length < 29) throw new Error('Unknown file format');
  const decipher = createDecipheriv('aes-256-gcm', secretsKey(), stored.subarray(1, 13));
  decipher.setAuthTag(stored.subarray(13, 29));
  return Buffer.concat([decipher.update(stored.subarray(29)), decipher.final()]);
}

export function decryptSecret(stored: string) {
  const [version, iv, tag, data] = stored.split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unknown secret format');
  const decipher = createDecipheriv('aes-256-gcm', secretsKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
