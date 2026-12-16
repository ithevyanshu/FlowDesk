import { extname } from 'node:path';
import type { UploadFileInfo } from '@nestjs/storage';

export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10 MiB
export const MAX_ATTACHMENTS_PER_NOTE = 5;

const OFFICE_TYPES: Record<string, string> = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** What a ticket attachment may be: screenshots, PDFs, logs, text and Office files. */
export const ATTACHMENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'text/plain',
  'text/csv',
  ...Object.values(OFFICE_TYPES),
];

/** Types a browser may show in a tab; everything else downloads. */
export const INLINE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf'];

const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/**
 * Recognises the formats the built-in detection doesn't: Office files (a zip
 * whose name says which kind) and plain text (valid UTF-8 without NUL bytes).
 * Runs only after images and PDFs were ruled out, and decides from the bytes;
 * the name only picks between kinds of a format the bytes already proved.
 */
export function detectAttachmentType(bytes: Buffer, file: UploadFileInfo): string | undefined {
  const ext = extname(file.originalname).toLowerCase();
  if (bytes.subarray(0, 4).equals(ZIP_SIGNATURE)) return OFFICE_TYPES[ext];
  if (bytes.includes(0)) return undefined;
  try {
    // stream: true tolerates a character cut off at the end of the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true });
  } catch {
    return undefined;
  }
  return ext === '.csv' ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8';
}
