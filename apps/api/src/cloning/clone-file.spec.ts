import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  CloneFileError,
  decodeClone,
  encodeClone,
  oneCopyAtATime,
  type ClonePayload,
} from './clone-file.js';

const payload = (text: string): ClonePayload => ({
  manifest: {
    format: 'flowdesk-clone',
    version: 1,
    schema: 1,
    mode: 'test',
    masked: true,
    maskedText: false,
    sourceInstance: '3f0c8f3e-6a0b-4c55-9a53-6a5a5f1f7a11',
    sourceName: 'http://localhost',
    organisation: 'Acme',
    exported: '2026-12-30T00:00:00.000Z',
    counts: {},
    files: 0,
  },
  tables: { tickets: [{ text }] },
  files: {},
});

describe('A clone file', () => {
  it('opens as it was made, with and without a key', () => {
    for (const key of [null, 'a-transfer-key']) {
      const { bytes, encrypted } = encodeClone(payload('hello'), key as never);
      expect(encrypted).toBe(!!key);
      expect(decodeClone(bytes, key as never).payload).toEqual(payload('hello'));
    }
  });

  it('stops a small file that unpacks to something huge', () => {
    const { bytes } = encodeClone(payload('a'.repeat(5_000_000)), null as never);
    expect(bytes.length).toBeLessThan(50_000);
    expect(() => decodeClone(bytes, null as never, 1_000_000)).toThrow(/unpacks to more than/);
  });

  it('says a workspace is too big when it is copied, not when the copy is opened', () => {
    expect(() => encodeClone(payload('a'.repeat(2_000)), null as never, 1_000)).toThrow(CloneFileError);
  });

  it('is made or opened one at a time, and a failure doesn’t block the next', async () => {
    let finish = () => {};
    const first = oneCopyAtATime(() => new Promise<string>((done) => (finish = () => done('one'))));
    await expect(oneCopyAtATime(async () => 'two')).rejects.toBeInstanceOf(ConflictException);
    finish();
    expect(await first).toBe('one');
    await expect(
      oneCopyAtATime(async () => {
        throw new CloneFileError('Too big');
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await oneCopyAtATime(async () => 'three')).toBe('three');
  });
});
