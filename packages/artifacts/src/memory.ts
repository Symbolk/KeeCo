import type { ArtifactRecord } from './types.js';
import type { ArtifactMetaStore } from './store.js';

const clone = (record: ArtifactRecord): ArtifactRecord => structuredClone(record);

export class InMemoryArtifactMetaStore implements ArtifactMetaStore {
  private records = new Map<string, ArtifactRecord>();
  private idempotency = new Map<string, string>();

  async insert(
    record: ArtifactRecord,
    idempotencyKey: string | null
  ): Promise<ArtifactRecord | null> {
    if (idempotencyKey !== null) {
      const key = `${record.tenantId}${idempotencyKey}`;
      const existingId = this.idempotency.get(key);
      if (existingId !== undefined) return null;
      this.idempotency.set(key, record.id);
    }
    this.records.set(record.id, clone(record));
    return clone(record);
  }

  async get(tenantId: string, id: string): Promise<ArtifactRecord | null> {
    const record = this.records.get(id);
    return record && record.tenantId === tenantId ? clone(record) : null;
  }

  async findById(id: string): Promise<ArtifactRecord | null> {
    const record = this.records.get(id);
    return record ? clone(record) : null;
  }

  async findByIdempotencyKey(tenantId: string, key: string): Promise<ArtifactRecord | null> {
    const id = this.idempotency.get(`${tenantId}${key}`);
    const record = id === undefined ? undefined : this.records.get(id);
    return record ? clone(record) : null;
  }

  async findLiveByDigest(tenantId: string, digest: string): Promise<ArtifactRecord | null> {
    const matches = [...this.records.values()]
      .filter(
        (record) =>
          record.tenantId === tenantId && record.digest === digest && record.status === 'available'
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    return matches[0] ? clone(matches[0]) : null;
  }

  async list(
    tenantId: string,
    options: { limit: number; status?: string }
  ): Promise<ArtifactRecord[]> {
    return [...this.records.values()]
      .filter(
        (record) =>
          record.tenantId === tenantId &&
          (options.status === undefined || record.status === options.status)
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, options.limit)
      .map(clone);
  }

  async updateStatus(
    tenantId: string,
    id: string,
    patch: {
      status: ArtifactRecord['status'];
      digest?: string | null;
      sizeBytes?: number;
      blobKey?: string | null;
      failureReason?: string | null;
      deletedAt?: Date | null;
    },
    now: Date
  ): Promise<boolean> {
    const record = this.records.get(id);
    if (!record || record.tenantId !== tenantId) return false;
    record.status = patch.status;
    if (patch.digest !== undefined) record.digest = patch.digest;
    if (patch.sizeBytes !== undefined) record.sizeBytes = patch.sizeBytes;
    if (patch.blobKey !== undefined) record.blobKey = patch.blobKey;
    if (patch.failureReason !== undefined) record.failureReason = patch.failureReason;
    if (patch.deletedAt !== undefined) record.deletedAt = patch.deletedAt;
    record.updatedAt = now;
    return true;
  }

  async countLiveByBlobKey(blobKey: string): Promise<number> {
    return [...this.records.values()].filter(
      (record) =>
        record.blobKey === blobKey && record.status !== 'deleted' && record.status !== 'failed'
    ).length;
  }

  async listCollectable(limit: number): Promise<ArtifactRecord[]> {
    return [...this.records.values()]
      .filter(
        (record) =>
          record.blobKey !== null && (record.status === 'failed' || record.status === 'deleted')
      )
      .slice(0, limit)
      .map(clone);
  }
}
