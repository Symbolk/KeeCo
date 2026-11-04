import { decodeBase64Text, encodeBase64Text } from '@keeco/contracts/base64';
import { createSha256Hasher } from '@keeco/contracts/sha256';
import { isEntityId } from '@keeco/ids';
import { blobKeyForDigest } from '@keeco/artifacts/portable';
import type {
  ArtifactBlobStore,
  ArtifactByteReader,
  ByteReadContext,
  StagingResult
} from '@keeco/artifacts/portable';
import type { TrustedFileFacility } from '../src/trusted-files.js';

const CHUNK_BYTES = 64 * 1024;
const DIGEST = /^[0-9a-f]{64}$/u;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('files_invalid_response');
  return value as Record<string, unknown>;
}
function size(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('files_invalid_response');
  return value;
}
function stagingId(value: unknown): asserts value is string {
  if (!isEntityId(value)) throw new Error('files_invalid_staging_id');
}
function digest(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !DIGEST.test(value)) throw new Error('files_invalid_digest');
}
function blobKey(value: unknown): asserts value is string {
  if (typeof value !== 'string') throw new Error('files_invalid_blob_key');
  const match = /^objects\/([0-9a-f]{2})\/([0-9a-f]{2})\/([0-9a-f]{64})(?:\.(.+))?$/u.exec(value);
  if (
    !match ||
    match[1] !== match[3]!.slice(0, 2) ||
    match[2] !== match[3]!.slice(2, 4) ||
    (match[4] !== undefined && !isEntityId(match[4]))
  )
    throw new Error('files_invalid_blob_key');
}
function stagingResult(value: unknown): StagingResult {
  const result = record(value);
  digest(result.digestHex);
  return { digestHex: result.digestHex, sizeBytes: size(result.sizeBytes) };
}

/** The native facility stores bytes; the shared ArtifactService owns identity and access. */
export class MobileArtifactBlobStore implements ArtifactBlobStore {
  private disposed = false;
  private readonly readers = new Set<ArtifactByteReader>();

  constructor(private readonly facility: TrustedFileFacility) {}

  private call(
    operation: Parameters<TrustedFileFacility['call']>[0],
    payload: unknown = {}
  ): unknown {
    if (this.disposed) throw new Error('files_closed');
    const response = this.facility.call(operation, JSON.stringify(payload));
    if (response.length > 128 * 1024) throw new Error('files_invalid_response');
    const result = record(JSON.parse(response));
    if (typeof result.error === 'string') throw new Error(`files_${result.error}`);
    if (!Object.hasOwn(result, 'value')) throw new Error('files_invalid_response');
    return result.value;
  }

  async putStaging(id: string, content: AsyncIterable<Uint8Array>): Promise<StagingResult> {
    stagingId(id);
    this.call('begin', { stagingId: id });
    try {
      const hash = createSha256Hasher();
      let sizeBytes = 0;
      for await (const bytes of content) {
        for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
          const chunk = bytes.subarray(offset, offset + CHUNK_BYTES);
          this.call('append', { stagingId: id, data: encodeBase64Text(chunk) });
          hash.update(chunk);
          sizeBytes += chunk.length;
          if (!Number.isSafeInteger(sizeBytes)) throw new Error('files_size_overflow');
        }
      }
      const expected = { digestHex: hash.digestHex(), sizeBytes };
      const stored = await this.inspectStaging(id);
      if (stored?.digestHex !== expected.digestHex || stored.sizeBytes !== expected.sizeBytes)
        throw new Error('files_integrity_mismatch');
      return expected;
    } catch (error) {
      // Preserve a cleanup failure as well: callers must know the staging file may remain.
      try {
        await this.discardStaging(id);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'files_staging_cleanup_failed', {
          cause: cleanup
        });
      }
      throw error;
    }
  }

  async commit(id: string, digestHex: string): Promise<string> {
    stagingId(id);
    digest(digestHex);
    const key = this.call('commit', { stagingId: id, digestHex });
    if (key !== blobKeyForDigest(digestHex, id)) throw new Error('files_invalid_commit');
    return key;
  }

  async openByteRead(key: string, context: ByteReadContext = {}): Promise<ArtifactByteReader> {
    blobKey(key);
    context.signal?.throwIfAborted();
    const opened = record(this.call('read-open', { blobKey: key }));
    const handle = size(opened.handle);
    let remaining = size(opened.sizeBytes);
    let ended = false;
    let closed: Promise<void> | undefined;
    const close = (): Promise<void> => {
      if (closed) return closed;
      ended = true;
      context.signal?.removeEventListener('abort', abort);
      closed = Promise.resolve().then(() => {
        this.call('read-close', { handle });
        this.readers.delete(reader);
      });
      return closed;
    };
    // Record the failed close for explicit close()/next(); never leak an event-listener rejection.
    const abort = () => {
      void close().catch(() => {});
    };
    const reader: ArtifactByteReader = {
      next: async () => {
        if (ended || context.signal?.aborted) {
          await close();
          return { done: true, value: undefined };
        }
        try {
          const result = record(this.call('read', { handle }));
          if (
            typeof result.done !== 'boolean' ||
            typeof result.data !== 'string' ||
            result.data.length > Math.ceil(CHUNK_BYTES / 3) * 4
          )
            throw new Error('files_invalid_response');
          const bytes = decodeBase64Text(result.data);
          if (
            encodeBase64Text(bytes) !== result.data ||
            bytes.length > CHUNK_BYTES ||
            bytes.length > remaining ||
            (!result.done && !bytes.length)
          )
            throw new Error('files_invalid_response');
          remaining -= bytes.length;
          if (result.done && remaining !== 0) throw new Error('files_read_truncated');
          if (result.done) await close();
          if (context.signal?.aborted) {
            await close();
            return { done: true, value: undefined };
          }
          return bytes.length ? { done: false, value: bytes } : { done: true, value: undefined };
        } catch (error) {
          try {
            await close();
          } catch (cleanup) {
            throw new AggregateError([error, cleanup], 'files_read_cleanup_failed', {
              cause: cleanup
            });
          }
          throw error;
        }
      },
      close
    };
    this.readers.add(reader);
    context.signal?.addEventListener('abort', abort, { once: true });
    if (context.signal?.aborted) await close();
    return reader;
  }

  async openRead(key: string): Promise<AsyncIterable<Uint8Array>> {
    const reader = await this.openByteRead(key);
    return {
      async *[Symbol.asyncIterator]() {
        try {
          for (;;) {
            const chunk = await reader.next();
            if (chunk.done) return;
            yield chunk.value;
          }
        } finally {
          await reader.close();
        }
      }
    };
  }

  async deleteBlob(key: string): Promise<void> {
    blobKey(key);
    this.call('delete', { blobKey: key });
  }
  async discardStaging(id: string): Promise<void> {
    stagingId(id);
    this.call('discard', { stagingId: id });
  }
  async inspectStaging(id: string): Promise<StagingResult | null> {
    stagingId(id);
    const value = this.call('inspect', { stagingId: id });
    return value === null ? null : stagingResult(value);
  }
  async blobInfo(key: string): Promise<{ sizeBytes: number } | null> {
    blobKey(key);
    const value = this.call('info', { blobKey: key });
    return value === null ? null : { sizeBytes: size(record(value).sizeBytes) };
  }
  private async *scan(kind: 'staging' | 'blobs'): AsyncIterableIterator<string> {
    let after: string | undefined;
    for (;;) {
      const page = record(this.call('list', { kind, after, limit: 100 }));
      if (!Array.isArray(page.keys) || page.keys.length > 100)
        throw new Error('files_invalid_response');
      let previous = after;
      for (const key of page.keys) {
        if (kind === 'staging') stagingId(key);
        else blobKey(key);
        if (previous !== undefined && key <= previous) throw new Error('files_invalid_cursor');
        previous = key;
        yield key;
      }
      if (page.nextCursor === null || page.nextCursor === undefined) return;
      if (!page.keys.length || page.nextCursor !== previous)
        throw new Error('files_invalid_cursor');
      after = previous;
    }
  }
  scanStaging(): AsyncIterableIterator<string> {
    return this.scan('staging');
  }
  scanBlobs(): AsyncIterableIterator<string> {
    return this.scan('blobs');
  }
  async listStaging(): Promise<string[]> {
    const keys: string[] = [];
    for await (const key of this.scanStaging()) keys.push(key);
    return keys;
  }
  async listBlobs(): Promise<string[]> {
    const keys: string[] = [];
    for await (const key of this.scanBlobs()) keys.push(key);
    return keys;
  }
  async close(): Promise<void> {
    if (this.disposed) return;
    const settled = await Promise.allSettled([...this.readers].map((reader) => reader.close()));
    this.call('dispose');
    this.disposed = true;
    const failures = settled.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    );
    if (failures.length)
      throw new AggregateError(
        failures.map((result) => result.reason),
        'files_close_failed'
      );
  }
}
