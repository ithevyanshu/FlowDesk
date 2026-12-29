import { ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { decryptSecret, encryptSecret } from '../assistant/secrets.js';
import { dayIn } from '../crm/days.js';

const line = (max: number) => z.string().trim().max(max);
/** Spaces and dashes are how people write these; what's stored has neither. */
const code = (pattern: RegExp, message: string) =>
  z
    .string()
    .max(60)
    .transform((s) => s.replace(/[\s-]/g, '').toUpperCase())
    .refine((s) => !s || pattern.test(s), message);

/** What only HR and the employee see. No Aadhaar number: nothing here needs one. */
export const privateSchema = z
  .object({
    dateOfBirth: z.union([z.literal(''), z.iso.date('Date of birth isn’t a date')]).refine((d) => !d || (d > '1900-01-01' && d < dayIn(new Date())), 'Date of birth isn’t possible'),
    homeAddress: line(1000),
    emergencyName: line(200),
    emergencyRelation: line(100),
    emergencyPhone: line(60),
    bankHolder: line(200),
    bankName: line(200),
    bankAccount: code(/^\d{6,20}$/, 'Bank account number should be 6 to 20 digits'),
    bankIfsc: code(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC should look like ABCD0123456'),
    pan: code(/^[A-Z]{5}\d{4}[A-Z]$/, 'PAN should look like ABCDE1234F'),
    uan: code(/^\d{12}$/, 'UAN should be 12 digits'),
    esiNumber: code(/^\d{10,17}$/, 'ESI number should be 10 to 17 digits'),
  })
  .partial()
  .strict();
export type PrivateDetails = z.infer<typeof privateSchema>;
export const PRIVATE_FIELDS = Object.keys(privateSchema.shape) as (keyof PrivateDetails)[];

export const seal = (value: unknown) => encryptSecret(JSON.stringify(value));

export function unseal<T>(stored: string): T {
  let plain: string;
  try {
    plain = decryptSecret(stored);
  } catch {
    throw new ServiceUnavailableException('This can’t be read: the server’s SECRETS_KEY is missing, or isn’t the one it was saved with');
  }
  return JSON.parse(plain) as T;
}
