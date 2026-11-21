import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Context, type Fiber } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import {
  SqliteStandardPluginStore,
  StandardPluginService,
  type StandardResourceOwner
} from '@keeco/plugin-platform';
import { PLUGIN_SCHEMA, parseAgentPluginPackage, toStandardPackageSupply } from '@keeco/imports';

// A real Cordis owner verifies lifecycle/storage behavior; no model is involved.
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-plugin-recovery-'));
  const filename = join(directory, 'test.sqlite');
  let db = await SqliteDatabase.open(filename);
  const actor = { tenantId: newEntityId(), subjectId: newEntityId(), subjectKind: 'user' as const };
  const identity = { kind: 'local-owner' as const, id: newEntityId() };
  const context = new Context();
  const resources = new Map<string, { id: string; fiber: Fiber }>();
  let failing = false,
    live = 0;
  const owner: StandardResourceOwner = {
    async acquire(request) {
      let resource = resources.get(request.acquisitionKey);
      if (!resource) {
        const fiber = context.plugin((ctx) => {
          live++;
          ctx.effect(() => () => {
            if (failing) throw new Error('resource still held');
            live--;
          });
        });
        resource = { id: newEntityId(), fiber };
        resources.set(request.acquisitionKey, resource);
        await fiber;
      }
      return { resourceId: resource.id, acquisitionKey: request.acquisitionKey };
    },
    async release(request) {
      const resource = resources.get(request.acquisitionKey);
      await resource?.fiber.dispose();
      resources.delete(request.acquisitionKey);
    }
  };
  const options = {
    artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
    authority: { authorize: async () => true },
    owners: { 'agent-skill': owner }
  };
  let store = await SqliteStandardPluginStore.open(db, async () => identity);
  let service = new StandardPluginService(store, options);
  const parsed = parseAgentPluginPackage({
    market: 'agent-plugins',
    files: [
      {
        path: 'plugin.json',
        content: Buffer.from(JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'recovery' }))
      },
      {
        path: 'skills/hello/SKILL.md',
        content: Buffer.from('---\nname: hello\ndescription: Say hello\n---\nHello.')
      }
    ]
  });
  if (!parsed.ok) throw new Error(parsed.error);
  const revision = await service.importPackage(
    actor,
    toStandardPackageSupply(parsed.pkg),
    'import'
  );
  const installed = await service.install(actor, {
    packageId: revision.packageId,
    idempotencyKey: 'install'
  });
  const active = await service.enable(actor, installed.id, installed.controlVersion);
  return {
    actor,
    identity,
    active,
    get db() {
      return db;
    },
    get store() {
      return store;
    },
    get service() {
      return service;
    },
    get live() {
      return live;
    },
    fail(value: boolean) {
      failing = value;
    },
    async reopen() {
      await db.close();
      db = await SqliteDatabase.open(filename);
      store = await SqliteStandardPluginStore.open(db, async () => identity);
      service = new StandardPluginService(store, options);
    },
    async close() {
      failing = false;
      await context.fiber.dispose();
      await db.close();
      await rm(directory, { recursive: true, force: true });
    }
  };
}

it('initializes the current schema and reopens without changing owners, references, or audits', async () => {
  const f = await fixture();
  try {
    const before = await f.store.transactStandard(f.actor.tenantId, (state) => state);
    const rows = (await f.db.query('SELECT * FROM standard_plugin_state')).rows;
    const admissions = (await f.db.query('SELECT * FROM plugin_component_admissions')).rows;
    expect(admissions).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      owner_key: `local-owner:${f.identity.id}`,
      owner: JSON.stringify(f.identity)
    });
    await f.reopen();
    expect(await f.store.transactStandard(f.actor.tenantId, (state) => state)).toEqual(before);
    expect((await f.db.query('SELECT * FROM standard_plugin_state')).rows).toEqual(rows);
    expect((await f.db.query('SELECT * FROM plugin_component_admissions')).rows).toEqual(
      admissions
    );
    expect(f.live).toBe(1);
  } finally {
    await f.close();
  }
});

it('records code trust with a successful enable and leaves it unset after a stale switch', async () => {
  const f = await fixture();
  try {
    const stopped = await f.service.disable(f.actor, f.active.id, f.active.controlVersion);
    const { revision } = await f.service.inspect(f.actor, f.active.id);
    const proof = {
      actor: f.actor,
      packageId: revision.packageId,
      revisionDigest: revision.digest
    };
    await expect(
      f.service.enable(f.actor, f.active.id, f.active.controlVersion, revision.digest)
    ).rejects.toThrow();
    expect(await f.service.codeApproved(proof)).toBe(false);
    const enabled = await f.service.enable(
      f.actor,
      f.active.id,
      stopped.controlVersion,
      revision.digest
    );
    expect(enabled.observedState).toBe('active');
    expect(await f.service.codeApproved(proof)).toBe(true);
  } finally {
    await f.close();
  }
});

for (const action of ['disable', 'revoke'] as const) {
  it(`retains failed ${action} receipts across store restart and confirms cleanup before completing`, async () => {
    const f = await fixture();
    try {
      f.fail(true);
      await expect(
        f.service[action](f.actor, f.active.id, f.active.controlVersion, 'lifecycle recovery test')
      ).rejects.toThrow();
      const failed = await f.service.inspect(f.actor, f.active.id);
      expect(failed.control.phase).toBe('release_failed');
      expect(failed.control.acquisitions[0]!.released).toBe(false);
      expect(failed.installation.observedState).toBe('failed');
      expect((await f.db.query('SELECT * FROM plugin_component_admissions')).rows).toEqual([]);
      expect(f.live).toBe(1);
      await f.reopen();
      expect((await f.service.inspect(f.actor, f.active.id)).control).toEqual(failed.control);
      await expect(
        f.service.enable(f.actor, f.active.id, failed.installation.controlVersion)
      ).rejects.toThrow();
      f.fail(false);
      const recovered = await f.service.recover(
        f.actor,
        f.active.id,
        failed.installation.controlVersion
      );
      expect(recovered.observedState).toBe(
        action === 'disable' ? 'installed_disabled' : 'tombstoned'
      );
      expect(recovered.id).toBe(f.active.id);
      expect(
        (await f.service.inspect(f.actor, f.active.id)).control.acquisitions.every(
          (row) => row.released
        )
      ).toBe(true);
      expect(f.live).toBe(0);
      await f.service.recover(f.actor, f.active.id, recovered.controlVersion);
      expect(f.live).toBe(0);
    } finally {
      await f.close();
    }
  });
}

it('rejects corruption of the current schema receipt without resetting plugin data', async () => {
  const f = await fixture();
  try {
    const before = (await f.db.query('SELECT * FROM standard_plugin_state')).rows;
    await f.db.query(
      "UPDATE keeco_domain_migrations SET checksum='invalid' WHERE domain='standard-plugins'"
    );
    await expect(
      SqliteStandardPluginStore.open(f.db, async () => f.identity)
    ).rejects.toMatchObject({ code: 'sqlite_migration_checksum_mismatch' });
    expect((await f.db.query('SELECT * FROM standard_plugin_state')).rows).toEqual(before);
  } finally {
    await f.close();
  }
});

it('updates plugins atomically after accumulated catalog history exceeds the worker request limit', async () => {
  const f = await fixture();
  try {
    const change = <T>(fn: Parameters<typeof f.store.transactStandard<T>>[1]) =>
      f.store.transactStandard(f.actor.tenantId, fn);
    const arrayBefore = await change((s) => s.audits);
    for (let n = 0; n < 3; n++)
      await change((s) => {
        s.audits.push({
          ...arrayBefore[0]!,
          id: newEntityId(),
          action: 'large-history',
          detail: { text: '简'.repeat(280000) }
        });
      });
    const stopped = await f.service.disable(f.actor, f.active.id, f.active.controlVersion);
    expect(stopped.observedState).toBe('installed_disabled');
    await change((s) => {
      s.audits[0]!.detail = { changed: true };
      s.audits.pop();
    });
    await f.reopen();
    const later = await change((s) => s.audits);
    expect(later[0]?.detail).toEqual({ changed: true });
    expect(later.filter((r) => r.action === 'large-history')).toHaveLength(3);
    expect((await f.db.query('SELECT * FROM plugin_component_admissions')).rows).toEqual([]);
  } finally {
    await f.close();
  }
});
