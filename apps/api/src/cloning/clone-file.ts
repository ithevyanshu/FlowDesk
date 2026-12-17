// The clone file: a workspace's rows and files as gzipped JSON, encrypted with the operator's
// TRANSFER_KEY (AES-256-GCM, which also proves the file wasn't edited) whenever it's set.
//
//   "FDCLONE" 0x01 0x00 <gzip>                      unencrypted: only "copy to test", never credentials
//   "FDCLONE" 0x01 0x01 <iv 12> <tag 16> <cipher>   encrypted
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { transferKey } from '../config-sets/file.js';

const MAGIC = Buffer.from('FDCLONE', 'ascii');
const VERSION = 1;
export const CLONE_FORMAT_VERSION = 1;
/** Uploads above this are refused; bigger workspaces wait for the command-line clone. */
export const MAX_CLONE_BYTES = 200 * 1024 * 1024;

export const CLONE_MODES = ['move', 'test'] as const;
export type CloneMode = (typeof CLONE_MODES)[number];

export const manifestSchema = z.object({
  format: z.literal('flowdesk-clone'),
  version: z.number().int().min(1),
  /** Migrations the source had: a clone from a newer FlowDesk is refused. */
  schema: z.number().int().min(0),
  mode: z.enum(CLONE_MODES),
  masked: z.boolean(),
  maskedText: z.boolean(),
  sourceInstance: z.uuid(),
  sourceName: z.string().max(300),
  organisation: z.string().max(200),
  exported: z.string().max(40),
  counts: z.record(z.string(), z.number().int().min(0)),
  files: z.number().int().min(0),
});
export type CloneManifest = z.infer<typeof manifestSchema>;

export interface ClonePayload {
  manifest: CloneManifest;
  /** Rows per table, as JSON: dates are ISO strings. */
  tables: Record<string, Record<string, unknown>[]>;
  /** File contents by storage key, base64. */
  files: Record<string, string>;
}

/** AES needs 32 bytes: hashing the operator's key gives them, whatever its length. */
const aesKey = (key: string) =>
  createHash('sha256').update(`flowdesk-clone:${key}`).digest();

export function encodeClone(
  payload: ClonePayload,
  key = transferKey(),
): {
  bytes: Buffer;
  encrypted: boolean;
} {
  const zipped = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  if (!key) {
    if (payload.manifest.mode === 'move')
      throw new Error(
        'Moving a workspace carries passwords: set TRANSFER_KEY first',
      );
    return {
      bytes: Buffer.concat([MAGIC, Buffer.from([VERSION, 0]), zipped]),
      encrypted: false,
    };
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', aesKey(key), iv);
  const data = Buffer.concat([cipher.update(zipped), cipher.final()]);
  return {
    bytes: Buffer.concat([
      MAGIC,
      Buffer.from([VERSION, 1]),
      iv,
      cipher.getAuthTag(),
      data,
    ]),
    encrypted: true,
  };
}

/**
 * Backups taken before a refresh hold everyone's passwords, so they're always encrypted, with
 * this instance's own SECRETS_KEY (or TRANSFER_KEY): they never leave it.
 */
export function backupKey(): string | null {
  const key = process.env.SECRETS_KEY || transferKey();
  return key ? `flowdesk-backup:${key}` : null;
}

export class CloneFileError extends Error {}

export function decodeClone(
  bytes: Buffer,
  key = transferKey(),
): {
  payload: ClonePayload;
  encrypted: boolean;
} {
  if (
    bytes.length < MAGIC.length + 2 ||
    !bytes.subarray(0, MAGIC.length).equals(MAGIC)
  )
    throw new CloneFileError('This isn’t a FlowDesk clone file');
  const version = bytes[MAGIC.length];
  const encrypted = bytes[MAGIC.length + 1] === 1;
  if (version > VERSION)
    throw new CloneFileError(
      'This clone comes from a newer FlowDesk. Update this instance first.',
    );
  let zipped = bytes.subarray(MAGIC.length + 2);
  if (encrypted) {
    if (!key)
      throw new CloneFileError(
        'This clone is encrypted: set the same TRANSFER_KEY here as on the instance it came from',
      );
    const iv = zipped.subarray(0, 12);
    const tag = zipped.subarray(12, 28);
    try {
      const decipher = createDecipheriv('aes-256-gcm', aesKey(key), iv);
      decipher.setAuthTag(tag);
      zipped = Buffer.concat([
        decipher.update(zipped.subarray(28)),
        decipher.final(),
      ]);
    } catch {
      throw new CloneFileError(
        'This clone can’t be opened: it was edited, or encrypted with another transfer key',
      );
    }
  }
  let raw: unknown;
  try {
    raw = JSON.parse(
      gunzipSync(zipped, { maxOutputLength: 2 * 1024 * 1024 * 1024 }).toString(
        'utf8',
      ),
    );
  } catch {
    throw new CloneFileError('This clone file is damaged');
  }
  const shape = z
    .object({
      manifest: manifestSchema,
      tables: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
      files: z.record(z.string(), z.string()),
    })
    .safeParse(raw);
  if (!shape.success)
    throw new CloneFileError(
      `This clone file isn’t one FlowDesk can read: ${shape.error.issues[0]?.path.join('.')}`,
    );
  // An unencrypted file is unchecked: it may never carry credentials.
  if (!encrypted && shape.data.manifest.mode === 'move')
    throw new CloneFileError(
      'A clone that moves a workspace must be encrypted',
    );
  return { payload: shape.data, encrypted };
}
