import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { SqliteDatabase, createPool } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import type { AppOwner, AppVersionInput, AppItemInput } from '@keeco/contracts';
import {
  parseAppDefinitionYaml,
  serializeAppDefinitionYaml,
  PgAppCatalog,
  SqliteAppCatalog,
  type AppCatalog
} from '@keeco/app-store';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

for (const engine of ['sqlite', 'postgresql'] as const) {
  describe.skipIf(engine === 'postgresql' && !existsSync('.local/test-database.yaml'))(
    `application catalog / ${engine}`,
    () => {
      const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
      const other: AppOwner = { kind: 'local-owner', id: newEntityId() };
      let catalog: AppCatalog;
      let release: AppVersionInput;
      let input: AppItemInput;
      let close: () => Promise<void>;
      let restart: () => Promise<void>;
      let mutate: (sql: string, values: string[]) => Promise<unknown>;

      beforeEach(async () => {
        const definition = parseAppDefinitionYaml(
          await readFile(
            new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url),
            'utf8'
          )
        );
        release = {
          definition,
          appYaml: serializeAppDefinitionYaml(definition),
          artifactDigest: `sha256:${'a'.repeat(64)}`
        };
        input = {
          key: definition.key,
          kind: definition.kind,
          meta: definition.meta,
          visibility: 'owner'
        };
        if (engine === 'sqlite') {
          const root = await mkdtemp(join(tmpdir(), 'keeco-application-catalog-'));
          const file = join(root, 'applications.sqlite');
          let db = await SqliteDatabase.open(file);
          close = async () => {
            await db.close();
            await rm(root, { recursive: true, force: true });
          };
          catalog = await SqliteAppCatalog.open(db);
          restart = async () => {
            await db.close();
            db = await SqliteDatabase.open(file);
            catalog = await SqliteAppCatalog.open(db);
          };
          mutate = (sql, values) => db.transaction([{ sql, params: values }]);
        } else {
          const config = await loadConfig('.local/test-database.yaml');
          if (!config.database) throw new Error('Isolated test database required');
          const schema = `application_${randomBytes(8).toString('hex')}`;
          const pool = createPool(boundedTestDatabase(config.database, schema), () => {});
          close = async () => {
            try {
              await dropTestSchema(pool, schema);
            } finally {
              await pool.end();
            }
          };
          await pool.query(`CREATE SCHEMA "${schema}"`);
          await pool.query(await readFile('migrations/0395_application_catalog.sql', 'utf8'));
          await pool.query(await readFile('migrations/0397_application_manifest.sql', 'utf8'));
          catalog = new PgAppCatalog(pool);
          restart = async () => {
            catalog = new PgAppCatalog(pool);
          };
          mutate = (sql, values) => {
            let index = 0;
            return pool.query(
              sql.replace(/\?/g, () => `$${++index}`),
              values
            );
          };
        }
      });
      afterEach(async () => {
        await close?.();
      });

      it('persists the complete definition and independent installation-free identity', async () => {
        const item = await catalog.create(owner, input);
        const version = await catalog.appendVersion(owner, item.id, release);
        const published = await catalog.publish(owner, item.id, version.id, 0);
        await restart();
        expect(await catalog.get(owner, item.id)).toEqual(published);
        expect(await catalog.getVersion(owner, item.id, version.id)).toEqual(version);
        expect(version.definition).toEqual(release.definition);
        expect(await catalog.listVersions(owner, item.id)).toEqual([version]);
        expect(version).not.toHaveProperty('manifest');
        expect(published).not.toHaveProperty('head');
        expect(published).not.toHaveProperty('installation');
      });

      it('does not translate or accept retired application records', async () => {
        await expect(
          catalog.create(owner, { ...input, kind: 'agent' } as never)
        ).rejects.toMatchObject({ code: 'app_invalid' });
        const item = await catalog.create(owner, input);
        await expect(
          catalog.appendVersion(owner, item.id, {
            label: '1',
            artifactDigest: release.artifactDigest,
            manifest: { schemaVersion: 1, hosts: ['desktop'], capabilities: [], permissions: [] }
          } as never)
        ).rejects.toMatchObject({ code: 'app_invalid' });
        await expect(
          catalog.appendVersion(owner, item.id, {
            ...release,
            definition: { ...release.definition, children: [] }
          } as never)
        ).rejects.toMatchObject({ code: 'app_invalid' });
      });

      it('does not reveal private versions or grant foreign management by knowing IDs', async () => {
        const item = await catalog.create(owner, input);
        const version = await catalog.appendVersion(owner, item.id, release);
        await catalog.publish(owner, item.id, version.id, 0);
        expect(await catalog.get(other, item.id)).toBeNull();
        expect(await catalog.getVersion(other, item.id, version.id)).toBeNull();
        expect(await catalog.list(other)).toEqual([]);
        for (const operation of [
          () => catalog.listVersions(other, item.id),
          () => catalog.appendVersion(other, item.id, release),
          () => catalog.withdraw(other, item.id, 1),
          () => catalog.revoke(other, item.id, version.id, 1)
        ])
          await expect(operation()).rejects.toMatchObject({ code: 'app_not_found' });
      });

      it('reveals public releases only after publication and stops discovery after withdrawal', async () => {
        const item = await catalog.create(owner, { ...input, visibility: 'public' });
        const version = await catalog.appendVersion(owner, item.id, release);
        expect(await catalog.get(other, item.id)).toBeNull();
        expect(await catalog.getVersion(other, item.id, version.id)).toBeNull();
        await catalog.publish(owner, item.id, version.id, 0);
        expect((await catalog.get(other, item.id))?.id).toBe(item.id);
        expect(await catalog.getVersion(other, item.id, version.id)).toEqual(version);
        await catalog.withdraw(owner, item.id, 1);
        expect(await catalog.get(other, item.id)).toBeNull();
        expect(await catalog.getVersion(other, item.id, version.id)).toBeNull();
      });

      it('deduplicates identical submissions and rejects changed definition or artifact under the same label', async () => {
        const item = await catalog.create(owner, input);
        const [a, b] = await Promise.all([
          catalog.appendVersion(owner, item.id, release),
          catalog.appendVersion(owner, item.id, release)
        ]);
        expect(a).toEqual(b);
        await expect(
          catalog.appendVersion(owner, item.id, {
            ...release,
            artifactDigest: `sha256:${'b'.repeat(64)}`
          })
        ).rejects.toMatchObject({ code: 'app_conflict' });
        await expect(
          catalog.appendVersion(owner, item.id, {
            ...release,
            definition: {
              ...release.definition,
              meta: { ...release.definition.meta, summary: 'Changed' }
            },
            appYaml: serializeAppDefinitionYaml({
              ...release.definition,
              meta: { ...release.definition.meta, summary: 'Changed' }
            })
          })
        ).rejects.toMatchObject({ code: 'app_conflict' });
        await expect(
          catalog.appendVersion(owner, item.id, {
            ...release,
            definition: { ...release.definition, key: 'another.application' }
          })
        ).rejects.toMatchObject({ code: 'app_invalid' });
      });

      it('publishes metadata from the exact version and fences simultaneous changes', async () => {
        const item = await catalog.create(owner, input);
        const a = await catalog.appendVersion(owner, item.id, release);
        const b = await catalog.appendVersion(owner, item.id, {
          ...release,
          definition: {
            ...release.definition,
            version: '2.0.0',
            meta: { ...release.definition.meta, name: '新名称' }
          },
          appYaml: serializeAppDefinitionYaml({
            ...release.definition,
            version: '2.0.0',
            meta: { ...release.definition.meta, name: '新名称' }
          })
        });
        const results = await Promise.allSettled([
          catalog.publish(owner, item.id, a.id, 0),
          catalog.publish(owner, item.id, b.id, 0)
        ]);
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
        const current = await catalog.get(owner, item.id);
        const selected = current?.publication.versionId === a.id ? a : b;
        expect(current?.meta).toEqual(selected.definition.meta);
        expect((await catalog.getVersion(owner, item.id, a.id))?.definition.meta).toEqual(
          release.definition.meta
        );
      });

      it('does not bind a version from a different application', async () => {
        const first = await catalog.create(owner, input);
        const second = await catalog.create(other, input);
        const version = await catalog.appendVersion(other, second.id, release);
        await expect(catalog.publish(owner, first.id, version.id, 0)).rejects.toMatchObject({
          code: 'app_not_found'
        });
        await expect(
          mutate('UPDATE application_heads SET version_id=? WHERE app_id=?', [version.id, first.id])
        ).rejects.toThrow();
      });

      it('enforces immutable versions and final revocation in the database itself', async () => {
        const item = await catalog.create(owner, input);
        const version = await catalog.appendVersion(owner, item.id, release);
        await expect(
          mutate('UPDATE application_versions SET definition_json=? WHERE id=?', ['{}', version.id])
        ).rejects.toThrow();
        await expect(
          mutate('UPDATE applications SET owner_id=? WHERE id=?', [other.id, item.id])
        ).rejects.toThrow();
        await catalog.revoke(owner, item.id, version.id, 0);
        await expect(
          mutate('UPDATE application_versions SET revoked_at=NULL WHERE id=?', [version.id])
        ).rejects.toThrow();
        await expect(catalog.publish(owner, item.id, version.id, 1)).rejects.toMatchObject({
          code: 'app_revoked'
        });
      });
    }
  );
}
