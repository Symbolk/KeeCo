import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  SqliteAppStoreLegacyInventory,
  publicationBinding
} from '@keeco/app-store';
import { NotificationService, SqliteNotificationStore } from '@keeco/notifications';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import { nativeAppStoreDescriptionHistory } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
import {
  AppStoreBuiltinHost,
  notificationsHostDefinition,
  findNativeNotificationsApplication
} from '../packages/plugins/dist/composition/app-store-agenda-host.js';

it.each(['failed', 'pending', 'disabled'] as const)(
  'retains old notifications %s intent and migrates only terminal enabled legacy preparation',
  async (state) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-notifications-native-')),
      db = await SqliteDatabase.open(join(root, 'data.sqlite'));
    let host: AppStoreBuiltinHost | undefined;
    try {
      const identity = await ensureTestLocalOwner(db),
        owner = { kind: 'local-owner' as const, id: identity.ownerId };
      const store = await SqliteNotificationStore.open(db);
      const service = new NotificationService(store);
      const managed = NotificationService.managed(
        store,
        async (_invocation, _scope, _capability, _args, action) => action(),
        async () => {
          await db.query('SELECT id FROM app_notifications LIMIT 0');
        }
      );
      const notification = await service.create({
        tenantId: identity.tenantId,
        userId: identity.userId,
        title: 'retained notification',
        sourceKey: 'old',
        body: 'retained body',
        level: 'info',
        actionLabel: '',
        actionRoute: ''
      });
      const read = await service.markRead(identity.tenantId, identity.userId, notification.id);
      const catalog = await SqliteAppStoreCatalog.open(db),
        installations = await SqliteAppStoreInstallations.open(db),
        source = new NativeAppStoreSource(catalog);
      const legacyDefinition = nativeAppStoreDescriptionHistory().find(
        (d) => d.sourceKey === 'notifications' && d.revision === '2026.10.31.1'
      )!;
      const reserved = await catalog.reserveSource(owner, legacyDefinition);
      const evidence = (await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      ))!;
      await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence
      });
      await source.initialize(owner);
      const old = (await catalog.findSource(
        owner,
        'keeco.native-descriptions',
        'notifications',
        '2026.10.31.1'
      ))!;
      const current = (await findNativeNotificationsApplication(catalog, owner))!;
      const inventory = new SqliteAppStoreLegacyInventory(db);
      await inventory.capture(owner, current.item.id, {
        domain: 'notifications',
        notifications: [{ id: read.id, readAt: read.readAt!.toISOString() }]
      });
      expect(await inventory.read(owner, current.item.id, 'notifications')).toEqual({
        phase: 'retained',
        facts: {
          domain: 'notifications',
          notifications: [{ id: read.id, readAt: read.readAt!.toISOString() }]
        }
      });
      const target = {
        kind: 'local-device' as const,
        host: 'desktop' as const,
        hostId: identity.deviceId
      };
      const oldPlan = await installations.createPlan(
        owner,
        {
          itemId: old.item.id,
          versionId: old.source!.versionId,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        },
        target
      );
      const previous = await installations.commit(owner, oldPlan.id, 'legacy-create');
      const oldScope = {
        owner,
        target,
        supported: [{ itemId: old.item.id, versionId: old.source!.versionId }]
      };
      if (state === 'failed') {
        const claimed = (await installations.claimPreparation(10000, oldScope))!;
        await installations.failPreparation(
          claimed.id,
          claimed.attempt,
          'app_store_host_unavailable',
          oldScope
        );
      }
      if (state === 'disabled')
        await installations.control(owner, previous.installation.id, {
          action: 'disable',
          expectedRevision: previous.installation.controlRevision,
          idempotencyKey: 'old-stop'
        });
      host = new AppStoreBuiltinHost(
        catalog,
        installations,
        source,
        {
          owner,
          target,
          probe: async () => ({
            ...notificationsHostDefinition.abi,
            ...(await managed.service.probe())
          })
        },
        notificationsHostDefinition
      );
      await host.tick();
      if (state === 'failed') {
        const admitted = await host.admitted();
        expect(admitted?.plan.versionId).toBe(current.source!.versionId);
      } else if (state === 'pending') {
        expect((await installations.getOperation(owner, previous.operation.id))?.phase).toBe(
          'pending'
        );
        expect(await host.admitted()).toBeNull();
        await host.recover(owner, old.item.id);
        await host.tick();
        expect((await host.admitted())?.plan.versionId).toBe(current.source!.versionId);
      } else {
        expect((await installations.get(owner, previous.installation.id))?.desiredState).toBe(
          'disabled'
        );
        expect(await host.admitted()).toBeNull();
      }
      expect((await service.list(identity.tenantId, identity.userId, 20)).data).toEqual([read]);
      expect((await inventory.read(owner, current.item.id, 'notifications'))?.facts).toEqual({
        domain: 'notifications',
        notifications: [{ id: read.id, readAt: read.readAt!.toISOString() }]
      });
      expect((await catalog.getSource(owner, old.item.id, old.source!.versionId))?.artifact).toBe(
        nativeAppStoreDescriptionHistory().find(
          (d) => d.sourceKey === 'notifications' && d.revision === '2026.10.31.1'
        )!.artifact
      );
    } finally {
      await host?.dispose();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it.each(['withdraw', 'revoke'] as const)(
  'recognizes retained old notification identity after %s without admitting it or preventing later native sources',
  async (control) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-notifications-retained-')),
      db = await SqliteDatabase.open(join(root, 'data.sqlite'));
    try {
      const catalog = await SqliteAppStoreCatalog.open(db),
        owner = { kind: 'local-owner' as const, id: newEntityId() },
        source = new NativeAppStoreSource(catalog);
      const definition = nativeAppStoreDescriptionHistory().find(
        (d) => d.sourceKey === 'notifications' && d.revision === '2026.10.31.1'
      )!;
      const reserved = await catalog.reserveSource(owner, definition),
        binding = await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id),
        evidence = (await source.verify(binding))!;
      const published = await catalog.publishAdmitted(
        owner,
        reserved.item.id,
        reserved.version.id,
        0,
        { id: newEntityId(), acceptedAt: new Date().toISOString(), evidence }
      );
      if (control === 'withdraw')
        await catalog.withdraw(owner, published.id, published.head.revision);
      else
        await catalog.revokeVersion(
          owner,
          published.id,
          reserved.version.id,
          published.head.revision
        );
      const result = await source.initialize(owner);
      expect(result.blocked.some((row) => row.sourceKey === 'notifications')).toBe(true);
      expect(result.items.some((row) => row.item.name === '飞书')).toBe(true);
      expect((await findNativeNotificationsApplication(catalog, owner))?.item.id).toBe(
        published.id
      );
      expect(
        (
          await catalog.findSource(
            owner,
            'keeco.native-descriptions',
            'notifications',
            '2026.11.01.1'
          )
        )?.source
      ).toBeNull();
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
