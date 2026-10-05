import { CallGate } from './admission.js';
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

function memoryShutDown(): MemoryError {
  return new MemoryError('memory_unavailable', 'Memory service has been shut down.');
}

export class MemoryService {
  private readonly gate = new CallGate();

  constructor(private readonly repository: MemoryStoreRepository) {}

  /** Stop accepting work. Calls already admitted still converge; drain() waits for them. */
  close(): void {
    this.gate.close();
  }

  drain(): Promise<void> {
    return this.gate.drain();
  }

  get closed(): boolean {
    return this.gate.closed;
  }

  private admit<T>(work: () => Promise<T>): Promise<T> {
    return this.gate.run(memoryShutDown, work);
  }

  /** Legacy List: limit <= 0 → 50, > 200 → 200. */
  list(tenantId: string, limit: number): Promise<MemoryStoreRecord[]> {
    return this.admit(async () => {
      requireTenant(tenantId);
      let effective = limit;
      if (effective <= 0) effective = DEFAULT_LIST_LIMIT;
      else if (effective > MAX_LIST_LIMIT) effective = MAX_LIST_LIMIT;
      return this.repository.list(tenantId, effective);
    });
  }

  get(tenantId: string, id: string): Promise<MemoryStoreRecord> {
    return this.admit(async () => {
      requireTenant(tenantId);
      return this.repository.get(tenantId, id);
    });
  }

  /** Legacy Create: trimmed non-empty name; scope defaults to tenant. */
  create(tenantId: string, input: CreateMemoryStore): Promise<MemoryStoreRecord> {
    return this.admit(async () => {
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
    });
  }

  /** Legacy Update: a present-but-empty name is rejected; pointer semantics otherwise. */
  update(tenantId: string, id: string, input: UpdateMemoryStore): Promise<MemoryStoreRecord> {
    return this.admit(async () => {
      requireTenant(tenantId);
      if (input.name !== undefined) {
        const trimmed = input.name.trim();
        if (trimmed === '') {
          throw new MemoryError('memory_name_required', 'Memory store name is required.');
        }
        return this.repository.update(tenantId, id, { ...input, name: trimmed });
      }
      return this.repository.update(tenantId, id, input);
    });
  }

  delete(tenantId: string, id: string): Promise<void> {
    return this.admit(async () => {
      requireTenant(tenantId);
      return this.repository.delete(tenantId, id);
    });
  }
}
