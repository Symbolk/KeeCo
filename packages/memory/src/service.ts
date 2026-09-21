import {
  MEMORY_DEFAULT_SCOPE,
  MemoryError,
  type CreateMemoryStore,
  type MemoryStoreRecord,
  type UpdateMemoryStore
} from './types.js';
import type { MemoryStoreRepository } from './store.js';

/**
 * Memory store use cases (P16 batch 1), ported from the legacy Go
 * `memory/service`. Error codes and messages are byte-identical to the legacy
 * apperr values; the tenant guard itself lives at the transport boundary in
 * the new assembly (session principal is always present), but the service
 * keeps the legacy trim-and-reject discipline for direct callers.
 */

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

function requireTenant(tenantId: string): void {
  // Legacy: apperr.KindUnauthenticated "tenant_context_required".
  if (tenantId.trim() === '') {
    throw new MemoryError('tenant_context_required', 'Tenant context is required.');
  }
}

export class MemoryService {
  constructor(private readonly repository: MemoryStoreRepository) {}

  /** Legacy List: limit <= 0 → 50, > 200 → 200. */
  async list(tenantId: string, limit: number): Promise<MemoryStoreRecord[]> {
    requireTenant(tenantId);
    let effective = limit;
    if (effective <= 0) effective = DEFAULT_LIST_LIMIT;
    else if (effective > MAX_LIST_LIMIT) effective = MAX_LIST_LIMIT;
    return this.repository.list(tenantId, effective);
  }

  async get(tenantId: string, id: string): Promise<MemoryStoreRecord> {
    requireTenant(tenantId);
    return this.repository.get(tenantId, id);
  }

  /** Legacy Create: trimmed non-empty name; scope defaults to tenant. */
  async create(tenantId: string, input: CreateMemoryStore): Promise<MemoryStoreRecord> {
    requireTenant(tenantId);
    const name = input.name.trim();
    if (name === '') {
      throw new MemoryError('memory_name_required', 'Memory store name is required.');
    }
    return this.repository.create(tenantId, {
      name,
      description: input.description,
      scope: input.scope === '' ? MEMORY_DEFAULT_SCOPE : input.scope,
      config: input.config ?? {}
    });
  }

  /** Legacy Update: a present-but-empty name is rejected; pointer semantics otherwise. */
  async update(tenantId: string, id: string, input: UpdateMemoryStore): Promise<MemoryStoreRecord> {
    requireTenant(tenantId);
    if (input.name !== undefined) {
      const trimmed = input.name.trim();
      if (trimmed === '') {
        throw new MemoryError('memory_name_required', 'Memory store name is required.');
      }
      return this.repository.update(tenantId, id, { ...input, name: trimmed });
    }
    return this.repository.update(tenantId, id, input);
  }

  async delete(tenantId: string, id: string): Promise<void> {
    requireTenant(tenantId);
    return this.repository.delete(tenantId, id);
  }
}
