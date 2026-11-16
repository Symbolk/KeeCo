import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import {
  SqliteAppStoreCatalog,
  AppStoreManagementService,
  SqliteAppStoreInstallations,
  publicationBinding
} from '@keeco/app-store';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import { currentNativeCatalogItem } from './helpers/native-catalog.js';
import * as definitions from '../packages/plugins/dist/composition/app-store-native-definitions.js';

it('advances the shipped agenda chain, retains old bytes and proof, and isolates published content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agenda-native-'));
  const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
  try {
    const catalog = await SqliteAppStoreCatalog.open(db);
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const history = definitions.nativeAppStoreDescriptionHistory();
    const old = history.find((d) => d.sourceKey === 'agenda' && d.revision === '2026.10.31.1')!;
    const reserved = await catalog.reserveSource(owner, old);
    const source = new NativeAppStoreSource(catalog);
    const binding = await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id);
    const evidence = await source.verify(binding);
    expect(evidence).not.toBeNull();
    await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
      id: newEntityId(),
      acceptedAt: new Date().toISOString(),
      evidence: evidence!
    });
    const beforeVersion = await catalog.getVersion(owner, reserved.item.id, reserved.version.id);
    const beforeProof = await catalog.getAdmission(owner, reserved.item.id, 1);
    const initialized = await source.initialize(owner);
    const current = initialized.items.find((r) => r.item.id === reserved.item.id)!;
    expect(current.version.label).toBe(definitions.AGENDA_NATIVE_REVISION);
    expect(current.version.manifest.presentation?.body).toBeTruthy();
    const management = new AppStoreManagementService(
      catalog,
      await SqliteAppStoreInstallations.open(db),
      { publication: source }
    );
    expect((await management.detail(owner, current.item.id)).version.manifest.presentation).toEqual(
      current.version.manifest.presentation
    );
    await expect(
      management.detail({ kind: 'local-owner', id: newEntityId() }, current.item.id)
    ).rejects.toMatchObject({ code: 'app_store_not_found' });
    expect(current.version.manifest.permissions).toEqual([
      'agenda.events.read',
      'agenda.events.create',
      'agenda.events.update',
      'agenda.events.delete'
    ]);
    expect(current.version.id).not.toBe(reserved.version.id);
    expect(await catalog.getVersion(owner, reserved.item.id, reserved.version.id)).toEqual(
      beforeVersion
    );
    expect(await catalog.getAdmission(owner, reserved.item.id, 1)).toEqual(beforeProof);
    expect((await catalog.getSource(owner, reserved.item.id, reserved.version.id))?.artifact).toBe(
      old.artifact
    );
    expect(await new NativeAppStoreSource(catalog).initialize(owner)).toEqual(initialized);
    expect(await source.verify(binding)).not.toBeNull();
    for (const shipped of definitions.nativeAppStoreDescriptions()) {
      const published = initialized.items.find((r) => r.item.name === shipped.item.name);
      expect(published?.version.label).toBe(shipped.version.label);
    }
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

for (const control of ['withdraw', 'revoke'] as const) {
  it(`does not resurrect an older published agenda after ${control}`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-presentation-stop-'));
    const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    try {
      const catalog = await SqliteAppStoreCatalog.open(db);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const old = definitions
        .nativeAppStoreDescriptionHistory()
        .find((d) => d.sourceKey === 'agenda' && d.revision === '2026.11.01.1')!;
      const reserved = await catalog.reserveSource(owner, old);
      const source = new NativeAppStoreSource(catalog);
      const evidence = (await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      ))!;
      const item = await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence
      });
      if (control === 'withdraw') await catalog.withdraw(owner, item.id, item.head.revision);
      else await catalog.revokeVersion(owner, item.id, reserved.version.id, item.head.revision);
      const before = await catalog.getItem(owner, item.id);
      const result = await source.initialize(owner);
      expect(result.blocked).toContainEqual({
        sourceKey: 'agenda',
        revision: definitions.AGENDA_NATIVE_REVISION,
        status: 'withdrawn'
      });
      expect(await catalog.getItem(owner, item.id)).toEqual(before);
      expect((await currentNativeCatalogItem(catalog, owner, 'agenda'))?.item.id).toBe(item.id);
      expect(
        await currentNativeCatalogItem(
          catalog,
          { kind: 'local-owner', id: newEntityId() },
          'agenda'
        )
      ).toBeNull();
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

it.each(['unchanged', 'withdraw', 'revoke', 'drift', 'lookup-error'] as const)(
  'handles %s after concurrent publication while its predecessor lookup is delayed',
  async (control) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-publication-race-'));
    const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    try {
      const catalog = await SqliteAppStoreCatalog.open(db),
        peer = await SqliteAppStoreCatalog.open(db);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const source = new NativeAppStoreSource(catalog);
      const old = definitions
        .nativeAppStoreDescriptionHistory()
        .find((d) => d.sourceKey === 'agenda' && d.revision === '2026.11.01.1')!;
      const reserved = await catalog.reserveSource(owner, old);
      const evidence = (await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      ))!;
      await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence
      });
      let release!: () => void, reached!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const paused = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const find = peer.findSource.bind(peer);
      let first = true;
      let finalLookups = 0;
      let controlledHead: typeof reserved.item | undefined;
      const lookupError = new Error('isolated recovery lookup failure');
      vi.spyOn(peer, 'findSource').mockImplementation(async (...args) => {
        if (first && args[2] === 'agenda' && args[3] === '2026.11.01.2') {
          first = false;
          reached();
          await held;
        }
        if (
          control === 'lookup-error' &&
          args[2] === 'agenda' &&
          args[3] === definitions.AGENDA_NATIVE_REVISION &&
          finalLookups === 2
        )
          throw lookupError;
        const result = await find(...args);
        if (
          args[2] === 'agenda' &&
          args[3] === definitions.AGENDA_NATIVE_REVISION &&
          ++finalLookups === 2 &&
          control !== 'unchanged'
        ) {
          // The recovery sees a real current-head snapshot; a control action wins
          // before its retry reads the catalog again. Do not replace source behavior.
          expect(result?.item.head.versionId).toBe(result?.source?.versionId);
          const item = result!.item;
          if (control === 'drift') {
            // Real isolated corruption must fail the retry's exact source verification.
            await db.query('UPDATE plugin_resource_items SET name=? WHERE id=?', [
              'altered native item',
              item.id
            ]);
          } else if (control === 'withdraw' || control === 'revoke') {
            controlledHead =
              control === 'withdraw'
                ? await catalog.withdraw(owner, item.id, item.head.revision)
                : await catalog.revokeVersion(
                    owner,
                    item.id,
                    result!.source!.versionId,
                    item.head.revision
                  );
          }
        }
        return result;
      });
      const slow = new NativeAppStoreSource(peer).initialize(owner);
      // Attach rejection handling before yielding; the assertion below still observes failure.
      void slow.catch(() => {});
      await paused;
      const fast = await source.initialize(owner);
      release();
      if (control === 'drift') {
        await expect(slow).rejects.toMatchObject({ code: 'app_store_source_drift' });
        return;
      }
      if (control === 'lookup-error') {
        await expect(slow).rejects.toBe(lookupError);
        return;
      }
      const result = await slow;
      if (control === 'unchanged') expect(result).toEqual(fast);
      else {
        expect(controlledHead).toBeDefined();
        expect(finalLookups).toBe(3);
        expect(result.blocked).toEqual([
          {
            sourceKey: 'agenda',
            revision: definitions.AGENDA_NATIVE_REVISION,
            status: control === 'withdraw' ? 'withdrawn' : 'revoked'
          }
        ]);
        expect(result.items).toEqual(
          fast.items.filter((entry) => entry.item.id !== reserved.item.id)
        );
        expect(result.items).toHaveLength(fast.items.length - 1);
        expect(result.items.at(-1)?.item.name).toBe('飞书');
        expect(await catalog.getItem(owner, reserved.item.id)).toEqual(controlledHead);
        const latest = fast.items.find((entry) => entry.item.id === reserved.item.id)!;
        const retained = await catalog.getVersion(owner, reserved.item.id, latest.version.id);
        expect(retained).not.toBeNull();
        expect(retained!.revokedAt !== null).toBe(control === 'revoke');
        expect(await catalog.getVersion(owner, reserved.item.id, reserved.version.id)).toEqual(
          reserved.version
        );
      }
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);
