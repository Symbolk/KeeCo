import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  AppStoreError,
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  publicationBinding
} from '@keeco/app-store';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import {
  AppStoreBuiltinHost,
  projectsHostDefinition
} from '../packages/plugins/dist/composition/app-store-agenda-host.js';
import { nativeAppStoreDescriptionHistory } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
import { deferred } from './helpers/resource-deferred.js';
import { testHost, testScope } from './helpers/app-store-preparation.js';

it.each(['recover', 'disabled', 'revoked', 'source-failure', 'persistent'] as const)(
  'handles persisted project preparation failure: %s',
  async (scenario) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-builtin-recovery-'));
    const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    let host: AppStoreBuiltinHost | undefined;
    try {
      const catalog = await SqliteAppStoreCatalog.open(db);
      const installations = await SqliteAppStoreInstallations.open(db);
      const source = new NativeAppStoreSource(catalog);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const old = nativeAppStoreDescriptionHistory().find(
        (d) => d.sourceKey === 'projects' && d.revision === '2026.11.01.1'
      )!;
      const reserved = await catalog.reserveSource(owner, old);
      const evidence = (await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      ))!;
      await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence
      });
      await source.initialize(owner);
      // Retain an older compatible version rather than silently selecting a new one.
      const mapped = (await catalog.findSource(
        owner,
        'keeco.native-descriptions',
        'projects',
        '2026.11.01.1'
      ))!;
      const plan = await installations.createPlan(
        owner,
        {
          itemId: mapped.item.id,
          versionId: mapped.source!.versionId,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        },
        testHost
      );
      const committed = await installations.commit(owner, plan.id, 'initial');
      const scope = await testScope(installations, owner);
      const operation = (await installations.claimPreparation(10000, scope))!;
      await installations.failPreparation(
        operation.id,
        operation.attempt,
        scenario === 'source-failure' ? 'app_store_source_drift' : 'app_store_host_unavailable',
        scope
      );
      if (scenario === 'disabled')
        await installations.control(owner, committed.installation.id, {
          action: 'disable',
          expectedRevision: committed.installation.controlRevision,
          idempotencyKey: 'stop'
        });
      if (scenario === 'revoked') {
        const item = (await catalog.getItem(owner, mapped.item.id))!;
        await catalog.revokeVersion(
          owner,
          mapped.item.id,
          mapped.source!.versionId,
          item.head.revision
        );
      }
      let live = false;
      const incarnation = newEntityId();
      host = new AppStoreBuiltinHost(
        catalog,
        installations,
        source,
        {
          owner,
          target: testHost,
          probe: async () => {
            if (!live) throw new Error('host still starting');
            if (
              scenario === 'persistent' &&
              (await installations.getOperation(owner, operation.id))?.phase === 'preparing'
            )
              throw new Error('host lost during preparation');
            return { ...projectsHostDefinition.abi, incarnation };
          }
        },
        projectsHostDefinition
      );
      await host.tick();
      expect(await installations.getOperation(owner, operation.id)).toMatchObject({
        phase: scenario === 'disabled' ? 'superseded' : 'failed',
        attempt: 1
      });
      live = true;
      await host.tick().catch((error) => {
        if (scenario !== 'revoked') throw error;
      });
      if (scenario === 'recover') {
        const admitted = await host.admitted();
        expect(admitted?.installation.id).toBe(committed.installation.id);
        expect(admitted?.plan.id).toBe(plan.id);
        expect(admitted?.plan.versionId).toBe(mapped.source!.versionId);
        expect(admitted?.installation.controlRevision).toBe(committed.installation.controlRevision);
        expect(await installations.getOperation(owner, operation.id)).toMatchObject({
          phase: 'succeeded',
          attempt: 2
        });
        await host.tick();
        expect(await installations.getOperation(owner, operation.id)).toMatchObject({
          phase: 'succeeded',
          attempt: 2
        });
      } else if (scenario === 'persistent') {
        for (let i = 0; i < 3; i++) await host.tick();
        expect(await installations.getOperation(owner, operation.id)).toMatchObject({
          phase: 'failed',
          attempt: 2
        });
        expect(await host.admitted()).toBeNull();
      } else {
        expect(await host.admitted()).toBeNull();
        expect(await installations.getOperation(owner, operation.id)).toMatchObject({
          phase: scenario === 'disabled' ? 'superseded' : 'failed',
          attempt: 1
        });
      }
    } finally {
      await host?.dispose();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it.each(['host-stop', 'probe-error'] as const)(
  'drains an initializing host on %s and resumes on restart',
  async (outcome) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-builtin-shutdown-'));
    const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    const entered = deferred<void>();
    const resume = deferred<void>();
    let host: AppStoreBuiltinHost | undefined;
    try {
      const catalog = await SqliteAppStoreCatalog.open(db);
      const installations = await SqliteAppStoreInstallations.open(db);
      const source = new NativeAppStoreSource(catalog);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      await source.initialize(owner);
      const mount = (probe: () => Promise<void>) => {
        const incarnation = newEntityId();
        return new AppStoreBuiltinHost(
          catalog,
          installations,
          source,
          {
            owner,
            target: testHost,
            probe: async () => {
              await probe();
              return { ...projectsHostDefinition.abi, incarnation };
            }
          },
          projectsHostDefinition
        );
      };

      host = mount(async () => {
        entered.resolve();
        await resume.promise;
      });
      const preparing = host.tick();
      await entered.promise;
      let drained = false;
      const shutdown = host.dispose().then(() => {
        drained = true;
      });
      await Promise.resolve();
      expect(drained).toBe(false);
      if (outcome === 'host-stop') {
        resume.resolve();
        await Promise.all([preparing, shutdown]);
      } else {
        const failure = new AppStoreError('app_store_host_unavailable');
        resume.reject(failure);
        expect(await Promise.allSettled([preparing, shutdown])).toEqual([
          { status: 'rejected', reason: failure },
          { status: 'rejected', reason: failure }
        ]);
      }
      expect(await installations.list(owner)).toEqual([]);

      host = mount(async () => {});
      await host.tick();
      expect((await host.admitted())?.installation.realizationState).toBe('ready');
      expect(await installations.list(owner)).toHaveLength(1);
    } finally {
      resume.resolve();
      await host?.dispose();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
