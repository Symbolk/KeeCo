import { expect, it } from 'vitest';
import { encodeBase64Text } from '@keeco/contracts/base64';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import { deviceFrameStream } from '../apps/mobile/host/device-execution-media.js';

function fixture(size = 140000) {
  const bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
  let released = false;
  const offsets: number[] = [];
  const facility = {
    readFrame(handle: number, offset: number) {
      if (handle !== 7 || released) throw new Error('invalid_handle');
      offsets.push(offset);
      return encodeBase64Text(bytes.subarray(offset, offset + 65536));
    },
    releaseFrame(handle: number) {
      if (handle !== 7) throw new Error('invalid_handle');
      released = true;
    }
  };
  return {
    bytes,
    facility,
    offsets,
    released: () => released,
    frame: { frameHandle: 7, byteSize: size, sha256: sha256BytesHex(bytes) }
  };
}
it('streams bounded chunks with backpressure and verifies content before finishing', async () => {
  const f = fixture();
  let total = 0;
  const reader = deviceFrameStream(f.facility, f.frame, async () => {});
  expect(f.offsets).toEqual([]);
  for await (const chunk of reader) {
    expect(chunk.length).toBeLessThanOrEqual(65536);
    expect(chunk).toEqual(f.bytes.subarray(total, total + chunk.length));
    total += chunk.length;
  }
  expect(total).toBe(140000);
  expect(f.offsets).toEqual([0, 65536, 131072]);
  expect(f.released()).toBe(true);
});
it('releases native bytes on revocation and early consumer exit', async () => {
  const f = fixture();
  let checks = 0;
  await expect(
    (async () => {
      for await (const _ of deviceFrameStream(f.facility, f.frame, async () => {
        if (++checks > 2) throw new Error('revoked');
      })) {
        /* consume */
      }
    })()
  ).rejects.toThrow('revoked');
  expect(f.released()).toBe(true);
  const next = fixture();
  for await (const _ of deviceFrameStream(next.facility, next.frame, async () => {})) break;
  expect(next.released()).toBe(true);
});
it('rejects truncated, oversized, noncanonical and digest-mismatched data without publication', async () => {
  for (const raw of ['', encodeBase64Text(new Uint8Array(65537)), 'AA==\n']) {
    const f = fixture();
    f.facility.readFrame = () => raw;
    await expect(
      (async () => {
        for await (const _ of deviceFrameStream(f.facility, f.frame, async () => {})) {
          /* Consume until validation rejects. */
        }
      })()
    ).rejects.toThrow();
    expect(f.released()).toBe(true);
  }
  const f = fixture();
  f.frame.sha256 = '0'.repeat(64);
  await expect(
    (async () => {
      for await (const _ of deviceFrameStream(f.facility, f.frame, async () => {})) {
        /* Consume until digest validation rejects. */
      }
    })()
  ).rejects.toThrow('digest');
  expect(f.released()).toBe(true);
});
