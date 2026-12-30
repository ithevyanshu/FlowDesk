import { z } from 'zod';
import { MAIL_SECURITY, SENDER_CHECKS, UNKNOWN_SENDERS } from '../database/schema.js';

export const mailboxSchema = z
  .object({
    enabled: z.boolean(),
    /** Where people write; replies to ticket emails go here. */
    address: z.email().max(254).toLowerCase(),
    host: z.string().trim().toLowerCase().regex(/^[a-z0-9.:_-]{1,253}$/, 'Give the server’s name, such as imap.example.com'),
    port: z.number().int().min(1).max(65_535),
    security: z.enum(MAIL_SECURITY),
    username: z.string().trim().min(1).max(254),
    /** Left out to keep the saved one; never sent back. */
    password: z.string().min(1).max(1000).optional(),
    folder: z.string().trim().min(1).max(200).default('INBOX'),
    unknownSenders: z.enum(UNKNOWN_SENDERS),
    senderCheck: z.enum(SENDER_CHECKS).default('verified'),
    /** What the mail server calls itself at the start of the Authentication-Results it adds, e.g. mx.google.com. */
    authServer: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9.:_-]{0,253}$/, 'Give the name only, such as mx.google.com')
      .nullable()
      .default(null)
      .transform((v) => v || null),
  })
  .strict();
export type MailboxDto = z.infer<typeof mailboxSchema>;
