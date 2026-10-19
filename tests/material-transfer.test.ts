import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  MaterialError,
  MaterialTransfer,
  type MaterialDescriptor,
  type MaterialPolicyPort,
  type MaterialPolicyReview,
  type MaterialSink
} from '@keeco/artifacts';
import type { ArtifactRecord } from '@keeco/artifacts';
import type {
  ArtifactReferenceFact,
  ArtifactReferenceRecord,
  ArtifactRetainInput
} from '@keeco/artifacts';

/**
 * EC-05a material transfer (source only). The fake sink mirrors
 * ArtifactService's idempotency and digest contract; the reference index is an
 * in-memory stand-in for the durable one. Executed by A05.
 */

const bytes = (text: string): AsyncIterable<Uint8Array> => ({
  async *[Symbol.asyncIterator]() {
    yield new TextEncoder().encode(text);
  }
});
const digestOf = (text: string): string =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`;

class FakeSink implements MaterialSink {
  records = new Map<string, ArtifactRecord>();
  puts = 0;
  /** Simulate a DB failure AFTER the bytes were read (S07). */
  failNextPuts = 0;

  async put(input: {
    tenantId: string;
    name: string;
    mediaType: string;
    content: AsyncIterable<Uint8Array>;
    createdBy: string;
    idempotencyKey: string;
    expectedDigest: string;
  }): Promise<{ record: ArtifactRecord; replayed: boolean }> {
    const existing = this.records.get(input.idempotencyKey);
    if (existing) return { record: existing, replayed: true };
    this.puts += 1;
    const chunks: Uint8Array[] = [];
    for await (const chunk of input.content) chunks.push(chunk);
    if (this.failNextPuts > 0) {
      this.failNextPuts -= 1;
      throw new Error('artifact_db_write_failed');
    }
    const payload = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
    const digest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
    if (digest !== input.expectedDigest) throw new Error('digest mismatch');
    const record: ArtifactRecord = {
      id: `a${this.puts}`,
      tenantId: input.tenantId,
      name: input.name,
      mediaType: input.mediaType,
      sizeBytes: payload.byteLength,
      digest,
      status: 'available',
      failureReason: null,
      blobKey: `blob:${digest}`,
      createdBy: input.createdBy,
      createdAt: new Date('2026-10-17T00:00:00Z'),
      updatedAt: new Date('2026-10-17T00:00:00Z'),
      deletedAt: null
    };
    this.records.set(input.idempotencyKey, record);
    return { record, replayed: false };
  }

  findByIdempotencyKey(_tenantId: string, key: string): Promise<ArtifactRecord | null> {
    return Promise.resolve(this.records.get(key) ?? null);
  }
}

class FakeReferences {
  rows = new Map<string, ArtifactReferenceRecord>();

  retain(input: ArtifactRetainInput): Promise<void> {
    this.rows.set(input.referenceId, {
      ...input,
      createdAt: input.createdAt ?? new Date(),
      expiresAt: input.expiresAt ?? null
    });
    return Promise.resolve();
  }

  release(_tenantId: string, referenceId: string): Promise<boolean> {
    return Promise.resolve(this.rows.delete(referenceId));
  }

  list(_tenantId: string, artifactId: string): Promise<ArtifactReferenceRecord[]> {
    return Promise.resolve([...this.rows.values()].filter((row) => row.artifactId === artifactId));
  }

  sweepExpired(now: Date): Promise<number> {
    let removed = 0;
    for (const [key, row] of this.rows) {
      if (row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()) {
        this.rows.delete(key);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }

  retained(fact: ArtifactReferenceFact): Promise<boolean> {
    return Promise.resolve(
      [...this.rows.values()].some((row) => row.artifactId === fact.artifactId)
    );
  }
}

const policy = (review: MaterialPolicyReview): MaterialPolicyPort => ({
  review: () => Promise.resolve(review)
});

const now = new Date('2026-10-17T00:00:00.000Z');
const descriptor = (
  text: string,
  overrides: Partial<MaterialDescriptor> = {}
): MaterialDescriptor => ({
  tenantId: 't1',
  createdBy: 'u1',
  name: 'report.txt',
  mediaType: 'text/plain',
  digest: digestOf(text),
  purpose: 'attachment',
  recipients: ['device:1'],
  retentionUntil: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
  ...overrides
});

const build = (review: MaterialPolicyReview = { allowed: true, disposition: 'migrate' }) => {
  const sink = new FakeSink();
  const references = new FakeReferences();
  const transfer = new MaterialTransfer(sink, references, policy(review), { now: () => now });
  return { sink, references, transfer };
};

describe('MaterialTransfer', () => {
  it('stores one copy per requestKey and replays the first receipt', async () => {
    const { sink, references, transfer } = build();
    const first = await transfer.submit({
      requestKey: 'r1',
      descriptor: descriptor('hello'),
      content: bytes('hello')
    });
    expect(first.replayed).toBe(false);
    expect(first.digest).toBe(digestOf('hello'));
    expect(sink.puts).toBe(1);
    expect(references.rows.size).toBe(1);

    const replay = await transfer.submit({
      requestKey: 'r1',
      descriptor: descriptor('hello'),
      content: bytes('hello')
    });
    expect(replay.replayed).toBe(true);
    expect(replay.artifactId).toBe(first.artifactId);
    expect(sink.puts).toBe(1);

    const receipt = await transfer.receipt('t1', 'r1');
    expect(receipt?.purpose).toBe('attachment');
    expect(receipt?.recipients).toEqual(['device:1']);
  });

  it('retries the same requestKey after a DB failure and leaves no half-visible copy (S07)', async () => {
    const { sink, references, transfer } = build();
    sink.failNextPuts = 1;
    await expect(
      transfer.submit({
        requestKey: 'r-retry',
        descriptor: descriptor('retry me'),
        content: bytes('retry me')
      })
    ).rejects.toThrow('artifact_db_write_failed');
    // The failed attempt committed no artifact and no reference.
    expect(sink.records.size).toBe(0);
    expect(references.rows.size).toBe(0);
    expect(await transfer.receipt('t1', 'r-retry')).toBeNull();

    const retried = await transfer.submit({
      requestKey: 'r-retry',
      descriptor: descriptor('retry me'),
      content: bytes('retry me')
    });
    expect(retried.replayed).toBe(false);
    expect(sink.records.size).toBe(1);
    expect(references.rows.size).toBe(1);

    // A lost receipt replays the committed copy instead of writing a second.
    const replayed = await transfer.submit({
      requestKey: 'r-retry',
      descriptor: descriptor('retry me'),
      content: bytes('retry me')
    });
    expect(replayed.replayed).toBe(true);
    expect(replayed.artifactId).toBe(retried.artifactId);
    expect(sink.records.size).toBe(1);
  });

  it('refuses the same requestKey with another payload before writing bytes (S03)', async () => {
    const { sink, transfer } = build();
    await transfer.submit({
      requestKey: 'r2',
      descriptor: descriptor('one'),
      content: bytes('one')
    });
    await expect(
      transfer.submit({
        requestKey: 'r2',
        descriptor: descriptor('two'),
        content: bytes('two')
      })
    ).rejects.toMatchObject({ code: 'material_conflict' });
    expect(sink.puts).toBe(1);
  });

  it('fails closed when the source policy denies or keeps the external authority', async () => {
    const denied = build({ allowed: false, disposition: 'migrate', reason: 'enterprise policy' });
    await expect(
      denied.transfer.submit({
        requestKey: 'r3',
        descriptor: descriptor('x'),
        content: bytes('x')
      })
    ).rejects.toBeInstanceOf(MaterialError);

    const external = build({ allowed: true, disposition: 'external-authority' });
    await expect(
      external.transfer.submit({
        requestKey: 'r4',
        descriptor: descriptor('x'),
        content: bytes('x')
      })
    ).rejects.toMatchObject({ code: 'material_not_permitted', status: 409 });
    expect(external.sink.puts).toBe(0);
  });

  it('enforces an expected digest, explicit recipients and a bounded retention window', async () => {
    const { transfer } = build();
    await expect(
      transfer.submit({
        requestKey: 'r5',
        descriptor: descriptor('actual', { digest: digestOf('other') }),
        content: bytes('actual')
      })
    ).rejects.toBeTruthy();
    await expect(
      transfer.submit({
        requestKey: 'r6',
        descriptor: descriptor('x', { recipients: [] }),
        content: bytes('x')
      })
    ).rejects.toMatchObject({ code: 'material_invalid' });
    await expect(
      transfer.submit({
        requestKey: 'r7',
        descriptor: descriptor('x', {
          retentionUntil: new Date(now.getTime() + 400 * 24 * 60 * 60 * 1000).toISOString()
        }),
        content: bytes('x')
      })
    ).rejects.toMatchObject({ code: 'material_invalid' });
  });

  it('releases only its own pin and sweeps expired declarations', async () => {
    const { references, transfer } = build();
    await transfer.submit({
      requestKey: 'r8',
      descriptor: descriptor('x', {
        retentionUntil: new Date(now.getTime() + 1_000).toISOString()
      }),
      content: bytes('x')
    });
    expect(await transfer.release('t1', 'r8')).toBe(true);
    expect(references.rows.size).toBe(0);
    await transfer.submit({
      requestKey: 'r9',
      descriptor: descriptor('y', {
        retentionUntil: new Date(now.getTime() + 1_000).toISOString()
      }),
      content: bytes('y')
    });
    expect(await transfer.sweep()).toBe(0);
    const later = new Date(now.getTime() + 3_600_000);
    expect(await references.sweepExpired(later)).toBe(1);
  });
});
