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
      expect((await findNativeAgendaApplication(catalog, owner))?.item.id).toBe(item.id);
      expect(
        await findNativeAgendaApplication(catalog, { kind: 'local-owner', id: newEntityId() })
      ).toBeNull();
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
}

import {
  AppStoreAgendaHost,
  findNativeAgendaApplication
} from '../packages/plugins/dist/composition/app-store-agenda-host.js';
import { testHost, testScope, testReceipt } from './helpers/app-store-preparation.js';
it.each(['2026.11.01.1', '2026.11.01.2'])(
  'retains a fixed %s binding, admission and prepared label after the presentation upgrade',
  async (retainedRevision) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-presentation-binding-'));
    const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    let host: AppStoreAgendaHost | undefined;
    try {
      const catalog = await SqliteAppStoreCatalog.open(db);
      const installations = await SqliteAppStoreInstallations.open(db);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const old = definitions
        .nativeAppStoreDescriptionHistory()
        .find((d) => d.sourceKey === 'agenda' && d.revision === retainedRevision)!;
      const reserved = await catalog.reserveSource(owner, old);
      const source = new NativeAppStoreSource(catalog);
      const evidence = (await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      ))!;
      await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence
      });
      const plan = await installations.createPlan(
        owner,
        {
          itemId: reserved.item.id,
          versionId: reserved.version.id,
          host: 'desktop',
          versionPolicy: 'fixed',
          configuration: []
        },
        testHost
      );
      const receipt = await installations.commit(owner, plan.id, 'fixed-before-presentation');
      // Protocol-level host fixture; composed-host live health is verified by its separate suite.
      let incarnation = newEntityId();
      host = new AppStoreAgendaHost(catalog, installations, source, {
        owner,
        target: testHost,
        probe: async () => ({ ...definitions.AGENDA_HOST_ABI, incarnation })
      });
      const scope = await testScope(installations, owner);
      const operation = await installations.claimPreparation(10000, scope);
      const prepared = testReceipt(operation, { kind: 'cordis', reference: 'fixture' });
      const { entryId, name, version, abi } = definitions.AGENDA_HOST_ABI;
      prepared.preparation!.implementations = [{ entryId, name, version, abi, incarnation }];
      await installations.completePreparation(operation!.id, operation!.attempt, prepared, scope);
      const before = await installations.get(owner, receipt.installation.id);
      await source.initialize(owner);
      await host.tick();
      const publisher = vi
        .spyOn(source, 'verify')
        .mockRejectedValue(new Error('publishing unavailable'));
      const readItem = catalog.getItem.bind(catalog);
      const presentation = vi.spyOn(catalog, 'getItem').mockImplementation(async (...args) => {
        const item = await readItem(...args);
        return item ? { ...item, name: 'Updated market presentation' } : item;
      });
      // The host can finish preparation between listing candidates and looking up
      // their admitted revision. The commit fence must receive the matching row.
      const listing = vi.spyOn(installations, 'list').mockResolvedValueOnce([receipt.installation]);
      const admitted = await host.admitted();
      listing.mockRestore();
      expect(admitted?.installation.effectiveRevisionId).toBe(admitted?.revision.id);
      expect(admitted?.installation).toEqual(before);
      expect(publisher).not.toHaveBeenCalled();
      presentation.mockRestore();
      publisher.mockRestore();
      expect(admitted?.plan.versionId).toBe(reserved.version.id);
      expect(await installations.get(owner, receipt.installation.id)).toEqual(before);
      const management = new AppStoreManagementService(catalog, installations, {
        publication: source
      });
      const detail = await management.installation(owner, receipt.installation.id);
      expect(detail.effective?.version).toEqual({
        id: reserved.version.id,
        label: retainedRevision
      });
      await expect(
        management.installation({ kind: 'local-owner', id: newEntityId() }, receipt.installation.id)
      ).rejects.toMatchObject({ code: 'app_store_not_found' });
      await expect(admitted!.assertLive()).resolves.toBeUndefined();
      const originalIncarnation = incarnation;
      incarnation = newEntityId();
      await expect(admitted!.assertLive()).rejects.toMatchObject({
        code: 'app_store_host_unavailable'
      });
      incarnation = originalIncarnation;
      await host.dispose();
      await expect(admitted!.assertLive()).rejects.toMatchObject({
        code: 'app_store_host_unavailable'
      });
    } finally {
      await host?.dispose();
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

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
            await db.query('UPDATE store_items SET name=? WHERE id=?', [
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
        expect(result.items.slice(-2).map((entry) => entry.item.name)).toEqual([
          '飞书',
          'HTTP 服务'
        ]);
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
