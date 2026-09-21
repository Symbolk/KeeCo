import type { CreateMemoryStore, MemoryStoreRecord, UpdateMemoryStore } from './types.js';

/**
 * Memory store persistence contract (P16 batch 1), ported from the legacy Go
 * `memory/service.Repository`. Tenant scope is explicit on every operation;
 * Get/Update/Delete of a missing row fail with `resource_not_found` (legacy
 * pgx.ErrNoRows → apperr not-found mapping).
 */
export interface MemoryStoreRepository {
  /** Legacy List: newest first, caller-clamped limit. */
  list(tenantId: string, limit: number): Promise<MemoryStoreRecord[]>;
  get(tenantId: string, id: string): Promise<MemoryStoreRecord>;
  create(tenantId: string, input: CreateMemoryStore): Promise<MemoryStoreRecord>;
  update(tenantId: string, id: string, input: UpdateMemoryStore): Promise<MemoryStoreRecord>;
  delete(tenantId: string, id: string): Promise<void>;
}
