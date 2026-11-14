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
