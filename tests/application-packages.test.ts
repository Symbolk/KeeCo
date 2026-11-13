import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, SqliteArtifactMetaStore, FsBlobStore } from '@keeco/artifacts';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { newEntityId } from '@keeco/ids';
import type { AppOwner, AppPackageUpload } from '@keeco/contracts';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteApplicationPackages,
  StoredApplicationPackages,
  sqliteApplicationDatabase,
  parseAppPackage,
  decodeAppPackageUpload
} from '@keeco/app-store';
import { externalArtifactCipher } from '../apps/api/src/app-store-external.js';

describe('standard application package retention', () => {
  let directory: string, db: SqliteDatabase, artifacts: ArtifactService;
  let packages: SqliteApplicationPackages, input: AppPackageUpload;
  const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const foreign: AppOwner = { kind: 'account', id: newEntityId() };
  const cipher = externalArtifactCipher(new SecretsBox({ masterKey: generateMasterKey() }));
  const content = 'Private component contents: never executed during intake.';
  async function connect() {
    db = await SqliteDatabase.open(join(directory, 'applications.sqlite'));
    packages = await SqliteApplicationPackages.open(db);
    const meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    artifacts = new ArtifactService(
      meta,
      new FsBlobStore(join(directory, 'bytes')),
      undefined,
      undefined,
      packages
    );
    packages.attach(artifacts, cipher);
  }
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-app-package-'));
    await connect();
    input = {
      files: [
        {
          path: 'app.yaml',
          base64: (
            await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url))
          ).toString('base64')
        },
        { path: 'assets/example.txt', base64: Buffer.from(content).toString('base64') },
        {
          path: 'assets/binary.dat',
          base64: Buffer.from(
            Uint8Array.from({ length: 147457 }, (_, index) => index % 251)
          ).toString('base64')
        }
      ]
    };
  });
  afterEach(async () => {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('retains encrypted exact bytes across restart and keeps concurrent retries idempotent', async () => {
    const [first, second] = await Promise.all([
      packages.retain(owner, input),
      packages.retain(owner, input)
    ]);
    expect(second.artifactDigest).toBe(first.artifactDigest);
    const rows = (await db.query('SELECT * FROM application_packages', [])).rows;
    expect(rows).toHaveLength(1);
    expect((await db.query('SELECT id FROM artifacts', [])).rows).toHaveLength(1);
    const row = rows[0]!;
    const { stream } = await artifacts.open(
      String(row['partition_id']),
      String(row['artifact_id'])
    );
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString()).not.toContain(content);
    expect(
      await packages.retained({
        tenantId: String(row['partition_id']),
        artifactId: String(row['artifact_id']),
        digest: null,
        blobKey: null
      })
    ).toBe(true);
    await db.close();
    await connect();
    expect(await packages.read(owner, first.artifactDigest)).toEqual(input);
    await artifacts.collectGarbage();
    expect(await packages.read(owner, first.artifactDigest)).toEqual(input);
  });

  it('isolates identical packages by owner and prevents ready package identity rewrites', async () => {
    const parsed = await packages.retain(owner, input);
    await expect(packages.read(foreign, parsed.artifactDigest)).rejects.toMatchObject({
      code: 'app_not_found'
    });
    await packages.retain(foreign, input);
    const rows = (await db.query('SELECT * FROM application_packages', [])).rows;
    expect(new Set(rows.map((row) => row['partition_id'])).size).toBe(2);
    expect(new Set(rows.map((row) => row['cipher_digest'])).size).toBe(2);
    await expect(
      db.transaction([
        { sql: 'UPDATE application_packages SET owner_id=?', params: [newEntityId()] }
      ])
    ).rejects.toThrow();
  });

  it('shares the existing artifact quota partition across packages belonging to one owner', async () => {
    await packages.retain(owner, input);
    await packages.retain(owner, {
      files: [...input.files, { path: 'additional.txt', base64: 'YQ==' }]
    });
    const rows = (await db.query('SELECT partition_id FROM application_packages', [])).rows;
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row['partition_id'])).size).toBe(1);
  });

  it('recovers a completed artifact after a lost package binding without another upload', async () => {
    const original = sqliteApplicationDatabase(db);
    const interrupted = new StoredApplicationPackages({
      ...original,
      write: async (statements) => {
        if (
          statements.some((statement) =>
            statement.sql.startsWith('UPDATE application_packages SET artifact_id=')
          )
        )
          throw new Error('simulated package binding interruption');
        await original.write(statements);
      }
    });
    interrupted.attach(artifacts, cipher);
    await expect(interrupted.retain(owner, input)).rejects.toThrow('binding interruption');
    expect(
      (await db.query('SELECT artifact_id FROM application_packages', [])).rows[0]?.['artifact_id']
    ).toBeNull();
    await db.close();
    await connect();
    const recovered = await packages.retain(owner, input);
    expect(await packages.read(owner, recovered.artifactDigest)).toEqual(input);
    expect((await db.query('SELECT id FROM artifacts', [])).rows).toHaveLength(1);
  });

  it('creates a draft with all files, reads only authorized versions and refuses revoked content', async () => {
    const catalog = await SqliteAppCatalog.open(db);
    const service = new ApplicationService(catalog, [], undefined, packages);
    const created = await service.create(owner, input, 'public');
    expect(created.app.publication.versionId).toBeNull();
    expect(await service.browse(foreign)).toEqual([]);
    expect(await service.readVersionPackage(owner, created.app.id, created.version.id)).toEqual(
      input
    );
    await expect(
      service.readVersionPackage(foreign, created.app.id, created.version.id)
    ).rejects.toMatchObject({ code: 'app_not_found' });
    const released = await catalog.publish(owner, created.app.id, created.version.id, 0);
    expect(await service.readVersionPackage(foreign, created.app.id, created.version.id)).toEqual(
      input
    );
    await catalog.revoke(owner, created.app.id, created.version.id, released.publication.revision);
    await expect(
      service.readVersionPackage(owner, created.app.id, created.version.id)
    ).rejects.toMatchObject({ code: 'app_revoked' });
    service.dispose();
  });

  it('does not acknowledge multi-file intake when the existing secrets service is unavailable', async () => {
    const unattached = await SqliteApplicationPackages.open(db);
    await expect(unattached.retain(owner, input)).rejects.toMatchObject({
      code: 'app_unavailable'
    });
    const parsed = parseAppPackage(decodeAppPackageUpload(input));
    await expect(unattached.read(owner, parsed.artifactDigest)).rejects.toMatchObject({
      code: 'app_not_found'
    });
    expect((await db.query('SELECT id FROM application_packages', [])).rows).toEqual([]);
  });

  it('retains all files of a host-shipped package through the same intake', async () => {
    const catalog = await SqliteAppCatalog.open(db);
    const service = new ApplicationService(catalog, [input], undefined, packages);
    const [detail] = await service.initialize(owner);
    expect(detail).toBeDefined();
    expect(await service.readVersionPackage(owner, detail!.app.id, detail!.version.id)).toEqual(
      input
    );
    service.dispose();
  });
});
