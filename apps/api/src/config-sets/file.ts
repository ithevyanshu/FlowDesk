// The config set file: JSON, signed with the operator's TRANSFER_KEY when both instances have it.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { canonical, CONFIG_TABLES } from './adapters.js';

export const FILE_FORMAT = 'flowdesk-config-set';
export const FILE_VERSION = 1;
export const MAX_ENTRIES = 5_000;
export const MAX_FILE_CHARS = 5_000_000;

const entry = z
  .object({
    table: z.enum(CONFIG_TABLES),
    id: z.string().min(1).max(100),
    op: z.enum(['upsert', 'delete']),
    name: z.string().max(400),
    key: z.string().max(400),
    data: z.record(z.string(), z.unknown()).nullable(),
    reason: z.string().max(400).nullable().optional(),
    actor: z.string().max(200).optional(),
    updatedAt: z.string().max(40).optional(),
  })
  .strict();

export const fileSchema = z
  .object({
    format: z.literal(FILE_FORMAT),
    version: z.number().int().min(1),
    /** How many migrations the source had: a set from a newer FlowDesk is refused. */
    schema: z.number().int().min(0),
    set: z
      .object({
        id: z.uuid(),
        name: z.string().min(1).max(200),
        description: z.string().max(2000),
        instance: z.uuid(),
        instanceName: z.string().max(300),
        exported: z.string().max(40),
      })
      .strict(),
    entries: z.array(entry).max(MAX_ENTRIES),
    signature: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict();
export type ConfigSetFile = z.infer<typeof fileSchema>;

/** The operator's key, when it's set and long enough to mean something. */
export function transferKey(): string | null {
  const key = process.env.TRANSFER_KEY ?? '';
  return key.length >= 32 ? key : null;
}

const mac = (key: string, file: Omit<ConfigSetFile, 'signature'>) =>
  createHmac('sha256', key).update(canonical(file)).digest('hex');

export function sign(file: Omit<ConfigSetFile, 'signature'>): ConfigSetFile {
  const key = transferKey();
  return key ? { ...file, signature: mac(key, file) } : file;
}

/** 'valid' (signed with our key), 'invalid' (signed, but edited or another key), or 'unsigned'. */
export function verify(file: ConfigSetFile): 'valid' | 'invalid' | 'unsigned' {
  if (!file.signature) return 'unsigned';
  const key = transferKey();
  if (!key) return 'unsigned';
  const { signature, ...rest } = file;
  const want = Buffer.from(mac(key, rest), 'hex');
  const got = Buffer.from(signature, 'hex');
  return want.length === got.length && timingSafeEqual(want, got)
    ? 'valid'
    : 'invalid';
}
