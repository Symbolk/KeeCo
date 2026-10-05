import { newEntityId } from '@keeco/ids';
import { MemoryError, type MemoryStoreRecord } from './types.js';
import type { MemoryStoreRepository } from './store.js';

export function newMemoryStoreId(): string {
  return newEntityId();
}

/**
 * In-memory repository (tests and no-database assemblies). Mirrors the
 * PostgreSQL adapter's observable contract: newest-first list, tenant scoping,
 * resource_not_found on missing rows, resource_conflict on the
 * UNIQUE(tenant_id, name) collision.
 */
export class InMemoryMemoryStoreRepository implements MemoryStoreRepository {
  private readonly rows = new Map<string, MemoryStoreRecord>();

  list(tenantId: string, limit: number): Promise<MemoryStoreRecord[]> {
    const items = [...this.rows.values()]
      .filter((row) => row.tenantId === tenantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
    return Promise.resolve(items);
  }

  get(tenantId: string, id: string): Promise<MemoryStoreRecord> {
    const row = this.rows.get(`${tenantId}/${id}`);
    if (!row) {
      return Promise.reject(new MemoryError('resource_not_found', 'Resource not found.'));
    }
    return Promise.resolve(row);
  }

  create(
    tenantId: string,
    input: {
      name: string;
      description: string;
      scope: string;
      config: Record<string, unknown>;
    }
  ): Promise<MemoryStoreRecord> {
    const conflict = [...this.rows.values()].some(
      (row) => row.tenantId === tenantId && row.name === input.name
    );
    if (conflict) {
      return Promise.reject(new MemoryError('resource_conflict', 'Resource already exists.'));
    }
    const now = new Date();
    const record: MemoryStoreRecord = {
      id: newMemoryStoreId(),
      tenantId,
      name: input.name,
      description: input.description,
      scope: input.scope,
      config: { ...input.config },
      enabled: true,
      createdAt: now,
      updatedAt: now
    };
    this.rows.set(`${tenantId}/${record.id}`, record);
    return Promise.resolve(record);
  }

  async update(
    tenantId: string,
    id: string,
    input: {
      name?: string;
      description?: string;
      scope?: string;
      config?: Record<string, unknown>;
      enabled?: boolean;
    }
  ): Promise<MemoryStoreRecord> {
    const current = await this.get(tenantId, id);
    const next: MemoryStoreRecord = {
      ...current,
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      scope: input.scope ?? current.scope,
      config: input.config !== undefined ? { ...input.config } : current.config,
      enabled: input.enabled ?? current.enabled,
      updatedAt: new Date()
    };
    const conflict = [...this.rows.values()].some(
      (row) => row.tenantId === tenantId && row.id !== id && row.name === next.name
    );
    if (conflict) {
      throw new MemoryError('resource_conflict', 'Resource already exists.');
    }
    this.rows.set(`${tenantId}/${id}`, next);
    return next;
  }

  async delete(tenantId: string, id: string): Promise<void> {
    await this.get(tenantId, id);
    this.rows.delete(`${tenantId}/${id}`);
  }
}
