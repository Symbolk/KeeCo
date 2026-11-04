import { expect } from 'vitest';
import { sha256BytesHex } from '@keeco/contracts/sha256';
import { blobKeyForDigest } from '@keeco/artifacts/portable';
import { MobileArtifactBlobStore } from '../../apps/mobile/host/artifact-blob-platform.js';
import type { TrustedFileFacility } from '../../apps/mobile/src/trusted-files.js';

export function nativeBytes() {
  const staging = new Map<string, Buffer>();
  const blobs = new Map<string, Buffer>();
  const reads = new Map<number, { bytes: Buffer; offset: number }>();
  let sequence = 0;
  const calls: Array<{ operation: string; input: Record<string, unknown> }> = [];
  const faults = { corrupt: false, close: false, truncate: false, cursor: false };
  const facility: TrustedFileFacility = {
    call(operation, payload) {
      const input = JSON.parse(payload) as Record<string, unknown>;
      const id = input.stagingId as string;
      const key = input.blobKey as string;
      calls.push({ operation, input });
      let value: unknown = null;
      switch (operation) {
        case 'begin':
          staging.set(id, Buffer.alloc(0));
          break;
        case 'append': {
          const bytes = Buffer.from(input.data as string, 'base64');
          expect(bytes.length).toBeLessThanOrEqual(65536);
          staging.set(id, Buffer.concat([staging.get(id)!, bytes]));
          break;
        }
        case 'inspect': {
          const bytes = staging.get(id);
          value = bytes
            ? {
                digestHex: sha256BytesHex(bytes),
                sizeBytes: bytes.length + (faults.corrupt ? 1 : 0)
              }
            : null;
          break;
        }
        case 'commit': {
          value = blobKeyForDigest(input.digestHex as string, id);
          blobs.set(value as string, staging.get(id)!);
          staging.delete(id);
          break;
        }
        case 'read-open': {
          const bytes = blobs.get(key)!;
          const handle = ++sequence;
          reads.set(handle, { bytes, offset: 0 });
          value = { handle, sizeBytes: bytes.length };
          break;
        }
        case 'read': {
          const reader = reads.get(input.handle as number)!;
          const chunk = faults.truncate
            ? Buffer.alloc(0)
            : reader.bytes.subarray(reader.offset, reader.offset + 65536);
          reader.offset += chunk.length;
          value = { done: !chunk.length, data: chunk.toString('base64') };
          break;
        }
        case 'read-close':
          if (faults.close) return JSON.stringify({ error: 'release_failed' });
          reads.delete(input.handle as number);
          break;
        case 'discard':
          staging.delete(id);
          break;
        case 'delete':
          blobs.delete(key);
          break;
        case 'info':
          value = blobs.has(key) ? { sizeBytes: blobs.get(key)!.length } : null;
          break;
        case 'list': {
          const keys = [...(input.kind === 'staging' ? staging : blobs).keys()]
            .sort()
            .filter((key) => key > ((input.after as string) ?? ''));
          const page = keys.slice(0, 100);
          value = {
            keys: page,
            nextCursor: faults.cursor ? 'wrong' : keys.length > 100 ? page.at(-1) : null
          };
          break;
        }
        case 'dispose':
          reads.clear();
          break;
      }
      return JSON.stringify({ value });
    }
  };
  return {
    facility,
    store: new MobileArtifactBlobStore(facility),
    calls,
    faults,
    staging,
    blobs,
    reads
  };
}
