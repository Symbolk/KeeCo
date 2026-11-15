import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { openComposition } from '@keeco/plugins/composition';
import { toBundlePackageSupply } from '@keeco/imports';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, InMemoryArtifactMetaStore, InMemoryBlobStore } from '@keeco/artifacts';
import { StandardPluginService, SqliteStandardPluginStore } from '@keeco/plugin-platform';
import {
  HostBundleOwner,
  initializeHostBundle,
  readHostBundle
} from '../apps/api/src/builtin-bundles.js';

it('assembles a host Bundle with the original Loader and fences reads/writes after a stop', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-builtin-bundle-'));
  const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
  const actor = { tenantId: newEntityId(), subjectId: newEntityId(), subjectKind: 'user' as const };
  const identity = { kind: 'local-owner' as const, id: newEntityId() };
  const store = await SqliteStandardPluginStore.open(db, async () => identity);
  const bundle = await readHostBundle('data');
  const context = new Context();
  const composition = openComposition(
    context,
    bundle.entries.map((entry) => ({ ...entry, disabled: true }))
  );
  let starts = 0,
    stops = 0;
  let finishRelease: (() => void) | undefined;
  let beganRelease: (() => void) | undefined;
  let releaseGate: Promise<void> | undefined;
  await composition.mountAll([
    {
      name: '@keeco/plugins/builtin/data',
      plugin: {
        name: 'data-probe',
        apply(scope) {
          starts++;
          scope.effect(() => async () => {
            beganRelease?.();
            await releaseGate;
            stops++;
          });
        }
      }
    }
  ]);
  const owner: HostBundleOwner = new HostBundleOwner({
    bundles: [bundle],
    composition,
    platform: 'desktop',
    service: (): StandardPluginService => service
  });
  const service: StandardPluginService = new StandardPluginService(store, {
    artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
    authority: {
      authorize: async (current) =>
        current.subjectId === actor.subjectId && current.tenantId === actor.tenantId
    },
    owners: { 'bundle-host': owner }
  });
  try {
    expect(starts).toBe(0);
    const installation = await initializeHostBundle(service, actor, bundle);
    expect(installation.observedState).toBe('active');
    expect(starts).toBe(1);
    const binding = await service.componentBinding(actor, installation.id, 'host');
    expect(owner.ready(installation.id, binding.resourceId)).toBe(true);
    expect(binding.packageKey).toBe('@keeco/bundle-data');
    const readBinding = (from: SqliteStandardPluginStore, userId = actor.subjectId) =>
      from.resolveUserComponent(
        actor.tenantId,
        userId,
        binding.packageKey,
        'host',
        installation.id
      );
    const admitted = await readBinding(store);
    expect(admitted?.binding).toEqual(binding);
    expect(admitted?.assets.length).toBeGreaterThan(0);
    // Reopen a populated v1 database with its original projection.
    await db.query('ALTER TABLE plugin_component_admissions DROP COLUMN assets');
    await db.query('ALTER TABLE plugin_component_admissions DROP COLUMN user_scope_id');
    await db.query(
      "DELETE FROM keeco_domain_migrations WHERE domain='standard-plugins' AND version=2"
    );
    await db.query("UPDATE keeco_schema_versions SET version=1 WHERE domain='standard-plugins'");
    const migrated = await SqliteStandardPluginStore.open(db, async () => identity);
    expect(await readBinding(migrated)).toEqual(admitted);
    expect(await readBinding(migrated, newEntityId())).toBeNull();
    expect(await migrated.installationScope(actor.tenantId, installation.id)).toEqual({
      scopeKind: 'user',
      scopeId: actor.subjectId
    });
    await db.query('CREATE TABLE example (value TEXT NOT NULL)');
    const guard = await store.componentUseGuard(actor.tenantId, binding);
    await db.withCommitGuard([guard], () =>
      db.query('INSERT INTO example(value) VALUES(?)', ['before'])
    );
    await expect(
      service.componentBinding({ ...actor, subjectId: newEntityId() }, installation.id, 'host')
    ).rejects.toThrow('authorized');

    releaseGate = new Promise<void>((resolve) => {
      finishRelease = resolve;
    });
    const releasing = new Promise<void>((resolve) => {
      beganRelease = resolve;
    });
    let settled = false;
    const stopping = service
      .disable(actor, installation.id, installation.controlVersion)
      .then((row) => {
        settled = true;
        return row;
      });
    await releasing;
    expect(settled).toBe(false);
    expect(owner.ready(installation.id, binding.resourceId)).toBe(false);
    await expect(
      db.withCommitGuard([guard], () => db.query('INSERT INTO example(value) VALUES(?)', ['stale']))
    ).rejects.toThrow('compare_and_swap');
    finishRelease!();
    const stopped = await stopping;
    expect(stopped.observedState).toBe('installed_disabled');
    expect(stops).toBe(1);
    expect(await readBinding(migrated)).toBeNull();
    expect((await db.query('SELECT value FROM example')).rows).toEqual([{ value: 'before' }]);
    expect((await initializeHostBundle(service, actor, bundle)).desiredState).toBe('disabled');
    expect(starts).toBe(1);
    const enabled = await service.enable(actor, installation.id, stopped.controlVersion);
    expect(enabled.observedState).toBe('active');
    expect(starts).toBe(2);
    const next = await service.componentBinding(actor, installation.id, 'host');
    expect(next.resourceId).not.toBe(binding.resourceId);
    await expect(db.withCommitGuard([guard], () => db.query('SELECT 1'))).rejects.toThrow(
      'compare_and_swap'
    );
    await db.withCommitGuard([await store.componentUseGuard(actor.tenantId, next)], () =>
      db.query('SELECT 1')
    );
    await service.setCodeApproval(actor, next.packageId, next.packageDigest, false);
    expect(owner.ready(installation.id, next.resourceId)).toBe(false);
    expect((await initializeHostBundle(service, actor, bundle)).desiredState).toBe('disabled');
  } finally {
    finishRelease?.();
    await composition.dispose();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['enabled', 'disabled', 'revoked'] as const)(
  'synchronizes shipped content on the original %s desktop installation',
  async (intent) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-bundle-update-'));
    const db = await SqliteDatabase.open(join(root, 'owner.sqlite'));
    try {
      const actor = {
        tenantId: newEntityId(),
        subjectId: newEntityId(),
        subjectKind: 'user' as const
      };
      const identity = { kind: 'local-owner' as const, id: newEntityId() };
      const store = await SqliteStandardPluginStore.open(db, async () => identity);
      const service = new StandardPluginService(store, {
        artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
        authority: { authorize: async () => true },
        owners: {
          'bundle-host': {
            acquire: async (context) => ({
              resourceId: newEntityId(),
              acquisitionKey: context.acquisitionKey
            }),
            release: async () => {}
          }
        }
      });
      const bundle = await readHostBundle('appweave');
      const oldSupply = toBundlePackageSupply([
        ...bundle.supply.files,
        { path: 'release-note.txt', content: new TextEncoder().encode('Earlier desktop release') }
      ]);
      const original = await initializeHostBundle(
        service,
        actor,
        { ...bundle, supply: oldSupply },
        { enabled: false }
      );
      if (intent === 'enabled') await service.enable(actor, original.id, original.controlVersion);
      if (intent === 'revoked')
        await service.setCodeApproval(actor, original.packageId, oldSupply.digest, false);
      const updated = await initializeHostBundle(service, actor, bundle, {
        syncShippedRevision: true
      });
      expect(updated).toMatchObject({
        id: original.id,
        desiredState: intent === 'enabled' ? 'enabled' : 'disabled',
        observedState: intent === 'enabled' ? 'active' : 'installed_disabled'
      });
      const versions = await service.listRevisions(actor);
      expect(versions.map((version) => version.digest)).toEqual([
        bundle.supply.digest,
        oldSupply.digest
      ]);
      expect(updated.packageId).toBe(versions[0]!.packageId);
      expect(
        await initializeHostBundle(service, actor, bundle, { syncShippedRevision: true })
      ).toEqual(updated);
      expect(await service.listInstallations(actor)).toMatchObject([
        { codeApproved: intent === 'enabled' }
      ]);
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('isolates account Bundle admission while retaining the host-owned shared service', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-shared-bundle-'));
  const db = await SqliteDatabase.open(join(root, 'owners.sqlite'));
  const actors = [0, 1].map(() => ({
    tenantId: newEntityId(),
    subjectId: newEntityId(),
    subjectKind: 'user' as const
  }));
  const identities = new Map(
    actors.map((actor) => [actor.tenantId, { kind: 'account' as const, id: newEntityId() }])
  );
  const store = await SqliteStandardPluginStore.open(db, async (tenant) => identities.get(tenant)!);
  const bundle = await readHostBundle('sessions');
  const composition = openComposition(new Context(), bundle.entries);
  let starts = 0,
    stops = 0;
  await composition.mountAll([
    {
      name: bundle.entries[0]!.name!,
      plugin: {
        name: 'shared-sessions',
        apply(ctx) {
          starts++;
          ctx.effect(() => () => {
            stops++;
          });
        }
      }
    }
  ]);
  const owner = new HostBundleOwner({
    bundles: [bundle],
    composition,
    platform: 'web',
    ownership: 'shared',
    service: () => service
  });
  const service: StandardPluginService = new StandardPluginService(store, {
    artifacts: new ArtifactService(new InMemoryArtifactMetaStore(), new InMemoryBlobStore()),
    authority: {
      authorize: async (actor) =>
        actors.some(
          (current) => current.tenantId === actor.tenantId && current.subjectId === actor.subjectId
        )
    },
    owners: { 'bundle-host': owner }
  });
  try {
    const installations = [];
    for (const actor of actors)
      installations.push(await initializeHostBundle(service, actor, bundle));
    const first = await service.componentBinding(actors[0]!, installations[0]!.id, 'host');
    const second = await service.componentBinding(actors[1]!, installations[1]!.id, 'host');
    const lifetime = owner.lifetime(bundle.supply.packageKey, first.installationId);
    let released = false;
    lifetime.onDispose(() => {
      released = true;
    });
    await service.disable(actors[0]!, first.installationId, first.controlVersion);
    expect(released).toBe(true);
    expect(lifetime.active).toBe(false);
    expect(owner.ready(first.installationId, first.resourceId)).toBe(false);
    expect(owner.ready(second.installationId, second.resourceId)).toBe(true);
    expect(composition.snapshot()[0]!.active).toBe(true);
    expect(starts).toBe(1);
    expect(stops).toBe(0);
    await expect(
      db.withCommitGuard([await store.componentUseGuard(actors[0]!.tenantId, second)], () =>
        db.query('SELECT 1')
      )
    ).rejects.toThrow('compare_and_swap');
    await db.withCommitGuard([await store.componentUseGuard(actors[1]!.tenantId, second)], () =>
      db.query('SELECT 1')
    );
    await service.disable(actors[1]!, second.installationId, second.controlVersion);
    expect(stops).toBe(0);
    await composition.dispose();
    expect(stops).toBe(1);
  } finally {
    await composition.dispose();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
