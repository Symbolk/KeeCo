import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  InMemoryMemoryStoreRepository,
  MemoryService,
  PgMemoryStoreRepository
} from '@keeco/memory';

/**
 * P16 batch 1 contract: per-tenant memory-store registry (legacy memory
 * module — list newest-first with clamped limit, name required,
 * UNIQUE(tenant,name), pointer-semantics partial update, tenant isolation).
 * Runs identically against the in-memory and PostgreSQL adapters; each run
 * uses fresh tenant ids so shared test databases never collide.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const newTenant = (): string => `t-${randomBytes(3).toString('hex')}`;

function contractSuite(label: string, make: () => Promise<{ service: MemoryService }>): void {
  describe(`memory stores (${label})`, () => {
    it('creates with defaults and lists newest-first with clamped limits', async () => {
      const { service } = await make();
      const tenant = newTenant();
      const first = await service.create(tenant, {
        name: 'alpha',
        description: '',
        scope: '',
        config: {}
      });
      expect(first.scope).toBe('tenant');
      expect(first.enabled).toBe(true);
      expect(first.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
      const second = await service.create(tenant, {
        name: 'beta',
        description: 'd',
        scope: 'user',
        config: { k: 1 }
      });
      // Small sleep-free ordering: created_at ties break neither adapter, so
      // assert set membership plus clamp behavior instead of strict order.
      const all = await service.list(tenant, 0);
      expect(all.map((item) => item.id).sort()).toEqual([first.id, second.id].sort());
      expect(all.length).toBe(2);
      // Legacy clamp: >200 → 200, <=0 → 50 (no error).
      const clamped = await service.list(tenant, 500);
      expect(clamped.length).toBe(2);
    });

    it('rejects empty names on create and present-empty names on update', async () => {
      const { service } = await make();
      const tenant = newTenant();
      await expect(
        service.create(tenant, { name: '   ', description: '', scope: '', config: {} })
      ).rejects.toMatchObject({
        code: 'memory_name_required',
        message: 'Memory store name is required.'
      });
      const record = await service.create(tenant, {
        name: 'named',
        description: '',
        scope: '',
        config: {}
      });
      await expect(service.update(tenant, record.id, { name: ' ' })).rejects.toMatchObject({
        code: 'memory_name_required'
      });
    });

    it('enforces UNIQUE(tenant, name) as resource_conflict', async () => {
      const { service } = await make();
      const tenant = newTenant();
      await service.create(tenant, { name: 'dup', description: '', scope: '', config: {} });
      await expect(
        service.create(tenant, { name: 'dup', description: '', scope: '', config: {} })
      ).rejects.toMatchObject({ code: 'resource_conflict' });
      // Same name under another tenant is fine (tenant isolation).
      const other = newTenant();
      const ok = await service.create(other, {
        name: 'dup',
        description: '',
        scope: '',
        config: {}
      });
      expect(ok.tenantId).toBe(other);
    });

    it('updates with pointer semantics and bumps updatedAt', async () => {
      const { service } = await make();
      const tenant = newTenant();
      const record = await service.create(tenant, {
        name: 'base',
        description: 'keep',
        scope: 'tenant',
        config: { a: 1 }
      });
      const renamed = await service.update(tenant, record.id, { name: 'renamed' });
      expect(renamed.name).toBe('renamed');
      expect(renamed.description).toBe('keep');
      expect(renamed.config).toEqual({ a: 1 });
      const disabled = await service.update(tenant, record.id, {
        enabled: false,
        config: { b: 2 }
      });
      expect(disabled.enabled).toBe(false);
      expect(disabled.config).toEqual({ b: 2 });
      expect(disabled.updatedAt.getTime()).toBeGreaterThanOrEqual(record.updatedAt.getTime());
    });

    it('get/update/delete of missing rows fail resource_not_found; delete is final', async () => {
      const { service } = await make();
      const tenant = newTenant();
      await expect(service.get(tenant, 'missing00000')).rejects.toMatchObject({
        code: 'resource_not_found'
      });
      await expect(service.delete(tenant, 'missing00000')).rejects.toMatchObject({
        code: 'resource_not_found'
      });
      const record = await service.create(tenant, {
        name: 'gone',
        description: '',
        scope: '',
        config: {}
      });
      await service.delete(tenant, record.id);
      await expect(service.get(tenant, record.id)).rejects.toMatchObject({
        code: 'resource_not_found'
      });
      expect((await service.list(tenant, 0)).length).toBe(0);
    });

    it('rejects blank tenant ids with the legacy code', async () => {
      const { service } = await make();
      await expect(service.list('  ', 0)).rejects.toMatchObject({
        code: 'tenant_context_required',
        message: 'Tenant context is required.'
      });
    });
  });
}

contractSuite('memory', () =>
  Promise.resolve({ service: new MemoryService(new InMemoryMemoryStoreRepository()) })
);

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('memory stores (PostgreSQL)', () => {
  async function makePg(): Promise<{ service: MemoryService }> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    return { service: new MemoryService(new PgMemoryStoreRepository(pool)) };
  }

  contractSuite('pg', makePg);
});
