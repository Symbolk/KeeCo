import { randomUUID } from 'node:crypto';
import { ArtifactError } from './types.js';
import type { ArtifactRecord } from './types.js';
import type { ArtifactBlobStore, ArtifactByteReader } from './blob.js';
import type { ArtifactMetaStore } from './store.js';

const newId = () => `art_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
const DIGEST_PREFIX = 'sha256:';
const digestPattern = /^sha256:[0-9a-f]{64}$/;

/**
 * Artifact service (P13): single-shot streaming upload with idempotent
 * replay, digest verification, atomic commit, and the compensating cleanups
 * the acceptance list demands — bytes committed while metadata fails are
 * removed; failed/deleted rows release their blob once refcount hits zero;
 * staging remnants of interrupted uploads are sweepable.
 */
export class ArtifactService {
  constructor(
    private readonly meta: ArtifactMetaStore,
    private readonly blobs: ArtifactBlobStore,
    private readonly now: () => Date = () => new Date()
  ) {}

  async put(input: {
    tenantId: string;
    name: string;
    mediaType: string;
    content: AsyncIterable<Uint8Array>;
    createdBy: string;
    idempotencyKey?: string;
    expectedDigest?: string;
  }): Promise<{ record: ArtifactRecord; replayed: boolean }> {
    const name = input.name.trim();
    const mediaType = input.mediaType.trim();
    if (
      input.tenantId.trim() === '' ||
      input.createdBy.trim() === '' ||
      name === '' ||
      name.length > 500 ||
      mediaType === '' ||
      mediaType.length > 200
    ) {
      throw new ArtifactError('artifact_invalid', 'artifact identity fields are invalid');
    }
    if (input.expectedDigest !== undefined && !digestPattern.test(input.expectedDigest.trim())) {
      throw new ArtifactError('artifact_invalid', 'expectedDigest must be sha256:<hex>');
    }

    const idempotencyKey = input.idempotencyKey?.trim() || null;
    let record: ArtifactRecord;
    if (idempotencyKey !== null) {
      const existing = await this.meta.findByIdempotencyKey(input.tenantId, idempotencyKey);
      if (existing) {
        if (existing.status === 'available') return { record: existing, replayed: true };
        // Interrupted attempt: discard its staging remnant and retry in place.
        await this.blobs.discardStaging(existing.id);
        record = existing;
      } else {
        record = await this.insertFresh(input, name, mediaType, idempotencyKey);
      }
    } else {
      record = await this.insertFresh(input, name, mediaType, null);
    }

    let staged;
    try {
      staged = await this.blobs.putStaging(record.id, input.content);
    } catch (error) {
      await this.fail(record, 'write_failed', error);
      throw new ArtifactError(
        'artifact_write_failed',
        error instanceof Error ? error.message : 'byte write failed'
      );
    }
    const digest = `${DIGEST_PREFIX}${staged.digestHex}`;
    await this.meta.updateStatus(record.tenantId, record.id, { status: 'verifying' }, this.now());

    if (input.expectedDigest !== undefined && input.expectedDigest.trim() !== digest) {
      await this.blobs.discardStaging(record.id);
      await this.fail(record, 'digest_mismatch', new Error('expected digest mismatch'));
      throw new ArtifactError(
        'artifact_digest_mismatch',
        `expected ${input.expectedDigest.trim()}, got ${digest}`
      );
    }

    const blobKey = await this.blobs.commit(record.id, staged.digestHex);
    const committed = await this.meta.updateStatus(
      record.tenantId,
      record.id,
      {
        status: 'available',
        digest,
        sizeBytes: staged.sizeBytes,
        blobKey,
        failureReason: null
      },
      this.now()
    );
    if (!committed) {
      // Bytes landed but metadata did not: remove the bytes, never leak them.
      await this.blobs.deleteBlob(blobKey);
      await this.fail(record, 'metadata_commit_failed', new Error('metadata commit failed'));
      throw new ArtifactError(
        'artifact_metadata_commit_failed',
        'metadata commit failed; bytes were rolled back'
      );
    }
    const final = await this.meta.get(record.tenantId, record.id);
    return { record: final ?? record, replayed: false };
  }

  /** Open a readable byte stream; only 'available' artifacts are readable. */
  async open(
    tenantId: string,
    id: string
  ): Promise<{ record: ArtifactRecord; stream: AsyncIterable<Uint8Array> }> {
    const { record, blobKey } = await this.readableRecord(tenantId, id);
    const stream = await this.blobs.openRead(blobKey);
    return { record, stream };
  }

  /**
   * E01 round-7 — cancellable byte read with a CONFIRMED release contract.
   * Identical tenant/status gating to open(), but the bytes come back as a
   * byte READER: cancelling the signal interrupts the read at the byte-IO
   * owner (a pending pull settles promptly; late bytes are never delivered),
   * and close() confirms the underlying release instead of assuming it.
   */
  async openReader(
    tenantId: string,
    id: string,
    context: { signal?: AbortSignal } = {}
  ): Promise<{ record: ArtifactRecord; reader: ArtifactByteReader }> {
    const { record, blobKey } = await this.readableRecord(tenantId, id);
    const reader = await this.blobs.openByteRead(blobKey, context);
    return { record, reader };
  }

  private async readableRecord(
    tenantId: string,
    id: string
  ): Promise<{ record: ArtifactRecord; blobKey: string }> {
    const record = await this.meta.get(tenantId, id);
    if (!record) throw new ArtifactError('artifact_not_found', 'artifact not found');
    if (record.status === 'deleted') {
      throw new ArtifactError('artifact_gone', 'artifact was deleted');
    }
    const blobKey = record.blobKey;
    if (record.status !== 'available' || blobKey === null) {
      throw new ArtifactError('artifact_invalid', `artifact is ${record.status}, not readable`);
    }
    return { record, blobKey };
  }

  /** Tombstone + refcounted blob release. */
  async remove(tenantId: string, id: string): Promise<ArtifactRecord> {
    const record = await this.meta.get(tenantId, id);
    if (!record) throw new ArtifactError('artifact_not_found', 'artifact not found');
    if (record.status === 'deleted') return record;
    const now = this.now();
    await this.meta.updateStatus(tenantId, id, { status: 'deleted', deletedAt: now }, now);
    if (record.blobKey !== null) {
      await this.releaseBlobIfOrphaned(record.blobKey);
      await this.meta.updateStatus(tenantId, id, { status: 'deleted', blobKey: null }, now);
    }
    const updated = await this.meta.get(tenantId, id);
    return updated ?? { ...record, status: 'deleted', deletedAt: now };
  }

  async get(tenantId: string, id: string): Promise<ArtifactRecord> {
    const record = await this.meta.get(tenantId, id);
    if (!record) throw new ArtifactError('artifact_not_found', 'artifact not found');
    return record;
  }

  /**
   * The tenant's OWN live record for a content digest (E01 round-6): the
   * resource proof a narrow read port resolves a logical reference through.
   * Blob keys are content-addressed and physically deduped ACROSS tenants;
   * this lookup stays tenant-scoped, so authorizing a read here authorizes it
   * by the referencing tenant's row — never by another tenant's identical
   * bytes.
   */
  findLiveByDigest(tenantId: string, digest: string): Promise<ArtifactRecord | null> {
    return this.meta.findLiveByDigest(tenantId, digest);
  }

  list(tenantId: string, options: { limit?: number; status?: string } = {}) {
    return this.meta.list(tenantId, {
      limit: Math.min(Math.max(options.limit ?? 50, 1), 200),
      ...(options.status !== undefined ? { status: options.status } : {})
    });
  }

  /**
   * Garbage sweep: staging remnants of interrupted uploads (no live
   * 'uploading' row), orphaned blobs (refcount zero), and collectable rows
   * still pinning a blob key. Idempotent; safe to run repeatedly.
   */
  async collectGarbage(options: { limit?: number } = {}): Promise<{
    stagingDiscarded: number;
    blobsDeleted: number;
    rowsReleased: number;
  }> {
    const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
    let stagingDiscarded = 0;
    let blobsDeleted = 0;
    let rowsReleased = 0;

    for (const stagingId of await this.blobs.listStaging()) {
      const owner = await this.meta.findById(stagingId);
      if (!owner || owner.status !== 'uploading') {
        await this.blobs.discardStaging(stagingId);
        stagingDiscarded += 1;
      }
    }

    for (const row of await this.meta.listCollectable(limit)) {
      if (row.blobKey === null) continue;
      await this.releaseBlobIfOrphaned(row.blobKey);
      await this.meta.updateStatus(
        row.tenantId,
        row.id,
        { status: row.status, blobKey: null },
        this.now()
      );
      rowsReleased += 1;
    }

    for (const blobKey of await this.blobs.listBlobs()) {
      if ((await this.meta.countLiveByBlobKey(blobKey)) === 0) {
        await this.blobs.deleteBlob(blobKey);
        blobsDeleted += 1;
      }
    }
    return { stagingDiscarded, blobsDeleted, rowsReleased };
  }

  private async releaseBlobIfOrphaned(blobKey: string): Promise<void> {
    if ((await this.meta.countLiveByBlobKey(blobKey)) === 0) {
      await this.blobs.deleteBlob(blobKey);
    }
  }

  private async insertFresh(
    input: { tenantId: string; createdBy: string },
    name: string,
    mediaType: string,
    idempotencyKey: string | null
  ): Promise<ArtifactRecord> {
    const now = this.now();
    const record: ArtifactRecord = {
      id: newId(),
      tenantId: input.tenantId,
      name,
      mediaType,
      sizeBytes: 0,
      digest: null,
      status: 'uploading',
      failureReason: null,
      blobKey: null,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    };
    const inserted = await this.meta.insert(record, idempotencyKey);
    if (!inserted) {
      throw new ArtifactError('artifact_invalid', 'idempotency key conflict');
    }
    return inserted;
  }

  private async fail(record: ArtifactRecord, reason: string, _error: unknown): Promise<void> {
    await this.meta.updateStatus(
      record.tenantId,
      record.id,
      { status: 'failed', failureReason: reason },
      this.now()
    );
  }
}
