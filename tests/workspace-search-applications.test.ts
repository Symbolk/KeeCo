import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  AppStoreManagementService,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations
} from '@keeco/app-store';
import { registerWorkspaceSearchRoutes } from '../apps/api/src/workspace-search.js';
import { searchStoreApplications } from '../apps/api/src/workspace-search-applications.js';

it('searches the authoritative visible catalog and reports provider failure separately from an empty result', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-store-search-'));
  const database = await SqliteDatabase.open(join(directory, 'data.sqlite'));
  const app = Fastify();
  try {
    const catalog = await SqliteAppStoreCatalog.open(database);
    const installations = await SqliteAppStoreInstallations.open(database);
    const service = new AppStoreManagementService(catalog, installations, {});
    const owner = { kind: 'account' as const, id: newEntityId() };
    const foreign = { kind: 'account' as const, id: newEntityId() };
    const create = async (
      name: string,
      subject = owner,
      visibility: 'owner' | 'public' = 'owner'
    ) => {
      const item = await catalog.createItem(subject, {
        kind: 'skill',
        name,
        summary: 'catalog only',
        publisherName: 'Example',
        visibility
      });
      const version = await catalog.appendVersion(subject, item.id, {
        label: '1',
        artifactDigest: `sha256:${'a'.repeat(64)}`,
        manifest: { schemaVersion: 1, hosts: ['desktop'], capabilities: [], permissions: [] }
      });
      await catalog.publish(subject, item.id, version.id, 0);
      return item;
    };
    const visible = await create('Needle personal');
    const publicItem = await create('Needle public', foreign, 'public');
    const privateItem = await create('Needle private', foreign);
    const principal = {
      accountPrincipal: { authentication: { accountId: owner.id } }
    } as unknown as FastifyRequest;
    const rows = await searchStoreApplications(service, principal, 'needle', 21);
    expect(new Set(rows.map((row) => row.id))).toEqual(new Set([visible.id, publicItem.id]));
    expect(rows.some((row) => row.id === privateItem.id)).toBe(false);
    // Retiring publication removes it from another owner's discovery without altering their data.
    await catalog.withdraw(foreign, publicItem.id, 1);
    expect(
      (await searchStoreApplications(service, principal, 'needle', 21)).map((row) => row.id)
    ).toEqual([visible.id]);
    const sql = vi.fn().mockResolvedValue({ rows: [] });
    let available = true;
    registerWorkspaceSearchRoutes(app, {
      pool: { query: sql } as unknown as Pool,
      resolveActor: () => ({ tenantId: 'tenant-alias', userId: 'member-alias' }),
      searchApplications: (_request, query, take) =>
        searchStoreApplications(available ? service : undefined, principal, query, take)
    });
    const request = {
      method: 'POST' as const,
      url: '/api/v1/search/query',
      payload: { category: 'capabilities', query: 'needle' }
    };
    const response = (await app.inject(request)).json();
    expect(response.unavailable).toEqual([]);
    expect(response.items).toMatchObject([
      { id: visible.id, href: `/market?id=${visible.id}`, kind: 'store-application' }
    ]);
    expect(
      sql.mock.calls.some(([query]) => String(query).includes('plugin_market_catalog_entries'))
    ).toBe(false);
    // Merge both authorities before pagination, including ties and a final short page.
    for (let i = 0; i < 25; i++) await create(`Needle ${i}`);
    const legacyRow = {
      id: newEntityId(),
      kind: 'skill',
      title: 'Needle legacy',
      excerpt: '',
      location: '技能',
      updated_at: new Date('2099-01-01'),
      matched_field: 'title'
    };
    sql.mockResolvedValue({ rows: [legacyRow] });
    const first = (await app.inject(request)).json();
    const second = (
      await app.inject({ ...request, payload: { ...request.payload, offset: 20 } })
    ).json();
    expect(first.items).toHaveLength(20);
    expect(first.hasMore).toBe(true);
    expect(second.items).toHaveLength(7);
    expect(second.hasMore).toBe(false);
    expect(
      new Set([...first.items, ...second.items].map((row: { id: string }) => row.id)).size
    ).toBe(27);
    expect(first.items[0].id).toBe(legacyRow.id);
    available = false;
    expect((await app.inject(request)).json().unavailable).toEqual(['capabilities']);
    await expect(
      searchStoreApplications(service, {} as FastifyRequest, 'needle', 21)
    ).rejects.toThrow('unavailable');
    expect(await service.searchItems(owner, 'no matching entry', 21)).toEqual([]);
    await expect(service.searchItems(owner, '', 2022)).rejects.toThrow();
  } finally {
    await app.close();
    await database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
