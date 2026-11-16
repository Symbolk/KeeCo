import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import {
  SqliteStandardPluginStore,
  StandardPluginService,
  sqlitePluginArtifactRetainer
} from '@keeco/plugin-platform';
import { PLUGIN_SCHEMA, parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';

it('persists a personal plugin under the real host owner and rejects reassignment or cross-owner records', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-owner-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  const owner = { kind: 'local-owner' as const, id: newEntityId() };
  const actor = { tenantId: newEntityId(), subjectId: newEntityId(), subjectKind: 'user' as const };
  const store = await SqliteStandardPluginStore.open(db, async () => owner);
  try {
    const service = new StandardPluginService(store, {
      artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
      authority: { authorize: async () => true }
    });
    const parsed = parseAgentPluginPackage({
      market: 'agent-plugins',
      files: [
        {
          path: 'plugin.json',
          content: Buffer.from(JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'owned' }))
        }
      ]
    });
    if (!parsed.ok) throw new Error(parsed.error);
    const revision = await service.importPackage(
      actor,
      toStandardPackageSupply(parsed.pkg),
      'import'
    );
    const installation = await service.install(actor, {
      packageId: revision.packageId,
      idempotencyKey: 'install'
    });
    expect(revision.owner).toEqual(owner);
    expect(installation.owner).toEqual(owner);
    const references = sqlitePluginArtifactRetainer(db);
    const asset = revision.assets[0]!;
    expect(await references.retained({ artifactId: asset.artifactId, digest: asset.digest })).toBe(
      true
    );
    expect(await references.retained({ artifactId: newEntityId(), digest: asset.digest })).toBe(
      true
    );
    expect(await references.retained({ artifactId: newEntityId(), digest: null })).toBe(false);
    const rows = (await db.query('SELECT owner_key,owner FROM standard_plugin_state')).rows;
    expect(rows[0]!.owner_key).toBe(`local-owner:${owner.id}`);
    expect(rows[0]!.owner_key).not.toContain(actor.tenantId);
    await expect(
      store.transactStandard(actor.tenantId, (state) => {
        state.installations[0]!.owner = { kind: 'enterprise', id: newEntityId() };
      })
    ).rejects.toThrow('Cross-owner');
    await expect(store.transactStandard(newEntityId(), () => {})).rejects.toThrow(
      'partition changed'
    );
    const reopened = await SqliteStandardPluginStore.open(db, async () => owner);
    expect(
      (await reopened.transactStandard(actor.tenantId, (state) => state.revisions[0]))?.owner
    ).toEqual(owner);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('upgrades the tenant-keyed plugin schema only after existing rows have a recorded owner', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-owner-upgrade-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  const owner = { kind: 'local-owner' as const, id: newEntityId() };
  const tenant = newEntityId();
  const domain = 'standard-plugins';
  const receipts = async () =>
    (
      await db.query(
        'SELECT version,checksum FROM keeco_domain_migrations WHERE domain=? ORDER BY version',
        [domain]
      )
    ).rows;
  try {
    await db.migrate(domain, 1, [
      {
        sql: 'CREATE TABLE standard_plugin_state(tenant_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL)'
      }
    ]);
    await db.query('INSERT INTO standard_plugin_state VALUES(?,?,?)', [tenant, 7, '{}']);
    const open = () => SqliteStandardPluginStore.open(db, async () => owner);
    await expect(open()).rejects.toThrow();
    const applied = await receipts();
    expect(applied).toEqual([
      { version: 1, checksum: 'eef7aa62cfc8132697173854a4c3488f4c3132b941b047dd29de83ff02c71583' },
      { version: 2, checksum: '3d4b6bb2a587733d43ea3db559f01ae960e52e1dfb8c330fc7ffd225ac8fe1f3' }
    ]);
    expect((await db.query('SELECT owner,owner_key FROM standard_plugin_state')).rows).toEqual([
      { owner: null, owner_key: null }
    ]);
    const row = {
      tenant_id: tenant,
      revision: 7,
      state: '{}',
      owner: JSON.stringify(owner),
      owner_key: `local-owner:${owner.id}`
    };
    // An original v2 host persisted its trusted owner before this upgrade.
    await db.query('UPDATE standard_plugin_state SET owner=?, owner_key=? WHERE tenant_id=?', [
      row.owner,
      row.owner_key,
      tenant
    ]);
    await open();
    await open();
    const upgraded = await receipts();
    expect(upgraded.slice(0, 2)).toEqual(applied);
    expect(upgraded.map((r) => r.version)).toEqual([1, 2, 3]);
    expect((await db.query('SELECT * FROM standard_plugin_state')).rows).toEqual([row]);
    expect(
      (
        await db.query('SELECT name FROM pragma_table_info(?)', ['plugin_component_admissions'])
      ).rows.map((r) => r.name)
    ).toEqual(expect.arrayContaining(['assets', 'user_scope_id']));
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
