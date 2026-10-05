import { createHash, webcrypto } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from './sha256';

afterEach(() => vi.unstubAllGlobals());

describe.each(['native', 'portable'] as const)(
  'SHA-256 using %s implementation',
  (implementation) => {
    it.each(['', 'abc', '中文正文与文件版本', 'a'.repeat(1_000_000)])(
      'matches standard SHA-256 bytes',
      async (value) => {
        vi.stubGlobal('crypto', implementation === 'native' ? webcrypto : undefined);
        expect(await sha256Hex(new TextEncoder().encode(value))).toBe(
          createHash('sha256').update(value).digest('hex')
        );
      }
    );

    it('hashes only the selected bytes of a buffer view', async () => {
      vi.stubGlobal('crypto', implementation === 'native' ? webcrypto : {});
      const bytes = new Uint8Array([0, 1, 128, 255, 3]).subarray(1, 4);
      expect(await sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
    });
  }
);

it('does not hide a failure from an available native digest implementation', async () => {
  vi.stubGlobal('crypto', {
    subtle: { digest: vi.fn().mockRejectedValue(new Error('digest failed')) }
  });
  await expect(sha256Hex(new Uint8Array())).rejects.toThrow('digest failed');
});
