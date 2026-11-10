import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  SqliteAppStoreCatalog,
  descriptionDigest,
  publicationBinding,
  type AppStoreSourceInput
} from '@keeco/app-store';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';

for (const name of ['sessions-original-v1', 'sessions-reused-v1'])
  it(`advances ${name} without rewriting historical source, version or admission`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-source-recovery-'));
    let db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    try {
      let catalog = await SqliteAppStoreCatalog.open(db),
        source = new NativeAppStoreSource(catalog);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const definition = JSON.parse(
        await readFile(
          new URL(`./fixtures/app-store-sources/${name}.json`, import.meta.url),
          'utf8'
        )
      ) as AppStoreSourceInput;
      const reserved = await catalog.reserveSource(owner, definition);
      const binding = await publicationBinding(
        catalog,
        owner,
        reserved.item.id,
        reserved.version.id
      );
      const evidence = await source.verify(binding);
      expect(evidence, 'exact shipped historical source is still verifiable').not.toBeNull();
      const prior = await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence: evidence!
      });
      const original = {
        version: await catalog.getVersion(owner, prior.id, reserved.version.id),
        source: await catalog.getSource(owner, prior.id, reserved.version.id),
        admission: await catalog.getAdmission(owner, prior.id, prior.head.revision)
      };
      const current = (await source.initialize(owner)).items.find((r) => r.item.id === prior.id)!;
      expect(current.version.label).toBe('2026.11.01.2');
      expect(current.item.head.revision).toBe(2);
      expect(current.version.id).not.toBe(reserved.version.id);
      expect((await catalog.getSource(owner, prior.id, current.version.id))?.predecessor).toBe(
        '2026.11.01.1'
      );
      expect(
        JSON.parse((await catalog.getSource(owner, prior.id, current.version.id))!.artifact).hostABI
          .entryId
      ).toBe('personal-local-sessions');
      await db.close();
      db = await SqliteDatabase.open(join(root, 'store.sqlite'));
      catalog = await SqliteAppStoreCatalog.open(db);
      source = new NativeAppStoreSource(catalog);
      expect((await source.initialize(owner)).items.find((r) => r.item.id === prior.id)).toEqual(
        current
      );
      expect({
        version: await catalog.getVersion(owner, prior.id, reserved.version.id),
        source: await catalog.getSource(owner, prior.id, reserved.version.id),
        admission: await catalog.getAdmission(owner, prior.id, prior.head.revision)
      }).toEqual(original);
      expect(await source.verify(original.admission!.evidence.binding)).not.toBeNull();
      const tampered = { ...definition, artifact: definition.artifact + ' ' };
      tampered.version = {
        ...definition.version,
        artifactDigest: descriptionDigest(tampered.artifact)
      };
      await expect(catalog.reserveSource(owner, tampered)).rejects.toMatchObject({
        code: 'app_store_source_drift'
      });
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

for (const control of ['withdrawn', 'revoked', 'tampered'] as const)
  it(`does not advance a ${control} historical sessions source`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-source-controls-'));
    const db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    try {
      const catalog = await SqliteAppStoreCatalog.open(db),
        source = new NativeAppStoreSource(catalog);
      const owner = { kind: 'local-owner' as const, id: newEntityId() };
      const definition = JSON.parse(
        await readFile(
          new URL('./fixtures/app-store-sources/sessions-original-v1.json', import.meta.url),
          'utf8'
        )
      ) as AppStoreSourceInput;
      if (control === 'tampered') {
        definition.artifact += ' ';
        definition.version.artifactDigest = descriptionDigest(definition.artifact);
      }
      const reserved = await catalog.reserveSource(owner, definition);
      if (control === 'tampered') {
        expect(
          await source.verify(
            await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
          )
        ).toBeNull();
        await expect(source.initialize(owner)).rejects.toMatchObject({
          code: 'app_store_source_drift'
        });
        expect((await catalog.listVersions(owner, reserved.item.id)).map((v) => v.label)).toEqual([
          '2026.11.01.1'
        ]);
        return;
      }
      const evidence = await source.verify(
        await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
      );
      const prior = await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
        id: newEntityId(),
        acceptedAt: new Date().toISOString(),
        evidence: evidence!
      });
      if (control === 'withdrawn') await catalog.withdraw(owner, prior.id, prior.head.revision);
      else if (control === 'revoked')
        await catalog.revokeVersion(owner, prior.id, reserved.version.id, prior.head.revision);

      const before = await catalog.getItem(owner, prior.id);
      expect((await source.initialize(owner)).blocked).toContainEqual({
        sourceKey: 'sessions',
        revision: '2026.11.01.2',
        status: 'withdrawn'
      });
      expect(await catalog.getItem(owner, prior.id)).toEqual(before);
      expect((await catalog.listVersions(owner, prior.id)).map((v) => v.label)).toEqual([
        '2026.11.01.1'
      ]);
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
