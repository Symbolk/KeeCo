import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  SqliteAppStoreLegacyInventory
} from '@keeco/app-store';

import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import { nativeAppStoreDescriptions } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
import { PersonalTodos } from '@keeco/plugins/builtin/personal-todos';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { testHost } from './helpers/app-store-preparation.js';

it('captures actual legacy facts once and atomically makes an explicit stop permanently managed without deleting content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-todos-legacy-'));
  const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
  try {
    const owner = await ensureTestLocalOwner(db),
      scope = { kind: 'local-owner' as const, id: owner.ownerId };
    const todos = await PersonalTodos.sqlite(db);
    const todo = await todos.create(owner.ownerId, {
      title: '保留待办',
      commandKey: 'preexisting'
    });
    const catalog = await SqliteAppStoreCatalog.open(db),
      installations = await SqliteAppStoreInstallations.open(db);
    const native = new NativeAppStoreSource(catalog);
    await native.initialize(scope);
    const mapping = (await catalog.findSource(
      scope,
      'keeco.native-descriptions',
      'todos',
      nativeAppStoreDescriptions().find((entry) => entry.sourceKey === 'todos')!.revision
    ))!;
    const inventory = new SqliteAppStoreLegacyInventory(db);
    const facts = { domain: 'todos' as const, todos: [todo.id] };
    await inventory.capture(scope, mapping.item.id, facts);
    expect(await inventory.read(scope, mapping.item.id, 'todos')).toEqual({
      phase: 'retained',
      facts
    });
    await inventory.capture(scope, mapping.item.id, { domain: 'todos', todos: [] });
    expect(await inventory.read(scope, mapping.item.id, 'todos')).toEqual({
      phase: 'retained',
      facts
    });
    const plan = await installations.createPlan(
      scope,
      {
        itemId: mapping.item.id,
        versionId: mapping.source!.versionId,
        host: 'desktop',
        versionPolicy: 'fixed',
        configuration: []
      },
      testHost
    );
    const installed = await installations.commit(scope, plan.id, 'legacy-pending');
    await db.query(
      "CREATE TRIGGER fail_legacy_event BEFORE INSERT ON plugin_resource_legacy_migration_events WHEN NEW.phase='managed' BEGIN SELECT RAISE(ABORT,'isolated_failure'); END"
    );
    const stop = {
      action: 'disable' as const,
      expectedRevision: installed.installation.controlRevision,
      idempotencyKey: 'legacy-stop'
    };
    await expect(installations.control(scope, installed.installation.id, stop)).rejects.toThrow();
    expect(await installations.get(scope, installed.installation.id)).toEqual(
      installed.installation
    );
    expect((await inventory.read(scope, mapping.item.id, 'todos'))?.phase).toBe('retained');
    await db.query('DROP TRIGGER fail_legacy_event');
    await installations.control(scope, installed.installation.id, stop);
    expect(await inventory.read(scope, mapping.item.id, 'todos')).toEqual({
      phase: 'managed',
      facts
    });
    await inventory.capture(scope, mapping.item.id, { domain: 'todos', todos: [] });
    expect(await inventory.read(scope, mapping.item.id, 'todos')).toEqual({
      phase: 'managed',
      facts
    });
    await expect(
      db.query("UPDATE plugin_resource_legacy_migrations SET phase='retained'")
    ).rejects.toThrow();
    await expect(
      db.query("UPDATE plugin_resource_legacy_migrations SET facts_json='{}'")
    ).rejects.toThrow();
    await expect(db.query('DELETE FROM plugin_resource_legacy_migration_events')).rejects.toThrow();
    expect((await todos.list(owner.ownerId)).todos.map((item) => item.id)).toEqual([todo.id]);
    todos.dispose();
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
