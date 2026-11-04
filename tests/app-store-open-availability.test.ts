import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import Fastify from 'fastify';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import { appStoreInstallationDetailSchema } from '@keeco/contracts';
import { AppStoreManagementService } from '@keeco/app-store';
import {
  appStoreRegistration,
  openComposition,
  sqliteOwnerRegistration
} from '@keeco/plugins/composition';
import { PersonalTodos } from '@keeco/plugins/builtin/personal-todos';
import {
  findNativeTodosApplication,
  todosHostDefinition
} from '../packages/plugins/dist/composition/app-store-agenda-host.js';
import { registerAppStoreRoutes } from '../apps/api/src/app-store.js';
import { ensureTestLocalOwner } from './helpers/local-owner.js';

it.each(['dispose', 'revoke', 'disable'] as const)(
  'projects read-only open availability from live admission and rejects after %s',
  async (boundary) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-store-open-'));
    const context = new Context();
    const composition = openComposition(context, [
      { id: 'db', name: '@keeco/storage-sqlite' },
      { id: 'store', name: '@keeco/app-store' }
    ]);
    const app = Fastify();
    let todos: PersonalTodos | undefined;
    try {
      await composition.mount(sqliteOwnerRegistration(join(root, 'data.sqlite')));
      await composition.mount(appStoreRegistration({ sqlite: true }));
      const db = context.sqliteDatabase;
      const identity = await ensureTestLocalOwner(db);
      const owner = { kind: 'local-owner' as const, id: identity.ownerId };
      let principal = owner;
      const store = context.appStore;
      await store.nativeSource.initialize(owner);
      const mapped = (await findNativeTodosApplication(store.catalog, owner))!;
      const target = {
        kind: 'local-device' as const,
        host: 'desktop' as const,
        hostId: identity.deviceId
      };
      const plan = await store.installations.createPlan(
        owner,
        {
          itemId: mapped.item.id,
          versionId: mapped.source!.versionId,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        },
        target
      );
      const pending = await store.installations.commit(owner, plan.id, 'open-test');
      registerAppStoreRoutes(app, {
        service: store.management,
        principal: () => ({ owner: principal })
      });
      const url = `/api/v1/app-store/installations/${pending.installation.id}`;
      const ledger = async () => ({
        plans: (await db.query('SELECT * FROM store_install_plans ORDER BY id')).rows,
        operations: (await db.query('SELECT * FROM store_install_operations ORDER BY id')).rows,
        revisions: (await db.query('SELECT * FROM store_install_revisions ORDER BY id')).rows
      });
      const before = await ledger();
      const unavailable = await app.inject(url);
      expect(unavailable.statusCode, unavailable.body).toBe(200);
      expect(unavailable.json()).toMatchObject({
        installation: { realizationState: 'pending' },
        actions: { openAvailable: false }
      });
      expect(await ledger()).toEqual(before);

      // Even a command adapter must never be called by a read-only projection.
      let opens = 0;
      const commandOnly = new AppStoreManagementService(store.catalog, store.installations, {
        host: {
          resolve: async () => target,
          open: async () => {
            opens++;
            return { path: '/never-opened' };
          }
        }
      });
      expect(await commandOnly.installation(owner, pending.installation.id)).toMatchObject({
        actions: { openAvailable: false }
      });
      expect(opens).toBe(0);

      todos = await PersonalTodos.sqlite(db);
      const consumer = store.attachTodosHost({
        owner,
        target,
        probe: async () => ({ ...todosHostDefinition.abi, ...(await todos!.probe()) })
      });
      await consumer.tick();
      const readyLedger = await ledger();
      const ready = await app.inject(url);
      expect(ready.statusCode, ready.body).toBe(200);
      expect(appStoreInstallationDetailSchema.parse(ready.json())).toMatchObject({
        installation: { realizationState: 'ready' },
        actions: { openAvailable: true }
      });
      const { actions: _actions, ...legacy } = ready.json();
      expect(appStoreInstallationDetailSchema.safeParse(legacy).success).toBe(true);
      expect(await ledger()).toEqual(readyLedger);
      principal = { ...owner, id: newEntityId() };
      const hidden = await app.inject(url);
      expect(hidden.statusCode, hidden.body).toBe(404);
      expect(hidden.body).not.toContain('openAvailable');
      principal = owner;

      if (boundary === 'dispose') await consumer.dispose();
      if (boundary === 'revoke') {
        const current = (await store.catalog.getItem(owner, mapped.item.id))!;
        await store.catalog.revokeVersion(
          owner,
          mapped.item.id,
          mapped.source!.versionId,
          current.head.revision
        );
      }
      if (boundary === 'disable') {
        const current = (await store.installations.get(owner, pending.installation.id))!;
        await store.installations.control(owner, current.id, {
          action: 'disable',
          expectedRevision: current.controlRevision,
          idempotencyKey: 'stop-open'
        });
      }
      const blocked = await app.inject(url);
      expect(blocked.statusCode, blocked.body).toBe(200);
      expect(blocked.json()).toMatchObject({ actions: { openAvailable: false } });
      const open = await app.inject({ method: 'POST', url: `${url}/open`, payload: {} });
      expect(open.statusCode, open.body).toBeGreaterThanOrEqual(400);
    } finally {
      await app.close();
      await composition.dispose();
      todos?.dispose();
      await rm(root, { recursive: true, force: true });
    }
  }
);
