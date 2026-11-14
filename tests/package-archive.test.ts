import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { StandardPluginService, SqliteStandardPluginStore } from '@keeco/plugin-platform';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';
import { PLUGIN_SCHEMA } from '@keeco/imports';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, FsBlobStore, SqliteArtifactMetaStore } from '@keeco/artifacts';
import { generateMasterKey, SecretsBox } from '@keeco/secrets';
import { newEntityId } from '@keeco/ids';
import { archivedApplicationPackages } from '@keeco/app-store';
import { externalArtifactCipher } from '../apps/api/src/app-store-external.js';
import { registerPackageArchive } from '../apps/api/src/package-archive.js';

const sha = (bytes: string | Buffer) =>
  'sha256:' + createHash('sha256').update(bytes).digest('hex');

it('recovers exact owner-private bytes across restart, including a completed unbound upload', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'keeco-retired-packages-'));
  const path = join(dir, 'archive.sqlite');
  let db = await SqliteDatabase.open(path);
  const app = Fastify();
  try {
    await db.query(`CREATE TABLE application_packages (
      id TEXT PRIMARY KEY, owner_kind TEXT, owner_id TEXT, partition_id TEXT,
      package_digest TEXT, generation_id TEXT, cipher_digest TEXT, cipher_size INTEGER,
      created_at TEXT, artifact_id TEXT
    )`);
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const partition = newEntityId();
    const cipher = externalArtifactCipher(new SecretsBox({ masterKey: generateMasterKey() }));
    const storage = async () => {
      const archive = await archivedApplicationPackages(db);
      const meta = new SqliteArtifactMetaStore(db);
      await meta.initialize();
      const artifacts = new ArtifactService(
        meta,
        new FsBlobStore(join(dir, 'bytes')),
        undefined,
        undefined,
        archive
      );
      archive.attach(artifacts, cipher);
      return { archive, artifacts };
    };
    let store = await storage();
    async function writeGeneration(mode: 'bound' | 'unbound' | 'interrupted' | 'wrong-inventory') {
      const id = newEntityId(),
        generation = newEntityId();
      // Exact header, file inventory, AAD and upload key written by the retired package format.
      const files = [
        { path: 'assets/binary.dat', content: Buffer.from([255, 0, 174, 32]) },
        { path: 'app.yaml', content: Buffer.from('private archived manifest ' + mode) }
      ];
      const inventory = files
        .map(({ path, content }) => ({ path, size: content.length, digest: sha(content) }))
        .reverse();
      const digest =
        mode === 'wrong-inventory'
          ? sha('different bytes')
          : sha(JSON.stringify({ format: 'keeco-app-package-v1', files: inventory }));
      const header = Buffer.from(
        JSON.stringify({
          format: 'keeco-app-storage-v1',
          files: files.map(({ path, content }) => ({ path, size: content.length }))
        })
      );
      const length = Buffer.alloc(4);
      length.writeUInt32BE(header.length);
      const packed = Buffer.concat([length, header, ...files.map((f) => f.content)]);
      const aad = Buffer.from(
        JSON.stringify(['keeco-app-package-v1', owner.kind, owner.id, id, digest])
      );
      const ciphertext = Buffer.from(await cipher.seal(packed, aad));
      expect(ciphertext.includes(files[1]!.content)).toBe(false);
      await db.query('INSERT INTO application_packages VALUES (?,?,?,?,?,?,?,?,?,NULL)', [
        id,
        owner.kind,
        owner.id,
        partition,
        digest,
        generation,
        sha(ciphertext),
        ciphertext.length,
        new Date().toISOString()
      ]);
      if (mode !== 'interrupted') {
        const result = await store.artifacts.put({
          tenantId: partition,
          createdBy: owner.id,
          name: generation,
          mediaType: 'application/vnd.keeco.encrypted-application-package',
          idempotencyKey: 'application-package:' + generation,
          expectedDigest: sha(ciphertext),
          content: (async function* () {
            yield ciphertext;
          })()
        });
        if (mode !== 'unbound')
          await db.query('UPDATE application_packages SET artifact_id=? WHERE id=?', [
            result.record.id,
            id
          ]);
      }
      return {
        id,
        digest,
        files: files.map(({ path, content }) => ({ path, base64: content.toString('base64') }))
      };
    }
    const bound = await writeGeneration('bound');
    const unbound = await writeGeneration('unbound');
    const interrupted = await writeGeneration('interrupted');
    await store.artifacts.close();
    await db.close();
    db = await SqliteDatabase.open(path);
    store = await storage();
    await store.artifacts.collectGarbage();
    expect((await store.archive.list(owner)).map((r) => r.digest).sort()).toEqual(
      [bound.digest, unbound.digest].sort()
    );
    expect(await store.archive.read(owner, interrupted.digest)).toBeNull();
    expect(await store.archive.read(owner, bound.digest)).toEqual({ files: bound.files });
    expect(await store.archive.read({ kind: 'account', id: owner.id }, bound.digest)).toBeNull();
    const root = '/api/v1/standard-plugins/package-archive';
    let activeOwner: string | null = owner.id;
    app.addHook('onRequest', async (request) => {
      request.localActor = activeOwner
        ? { ownerId: activeOwner, userId: 'test-user', tenantId: 'test-tenant' }
        : null;
    });
    registerPackageArchive(app, () => store.archive);
    const restored = await app.inject(root + '/' + unbound.digest);
    expect(restored.statusCode).toBe(200);
    expect(restored.headers['cache-control']).toBe('private, no-store');
    expect(restored.json()).toEqual({ files: unbound.files });
    expect(
      (await db.query('SELECT artifact_id FROM application_packages WHERE id=?', [unbound.id]))
        .rows[0]?.artifact_id
    ).toBeNull();
    activeOwner = newEntityId();
    expect((await app.inject(root + '?ownerId=' + owner.id)).json()).toEqual([]);
    expect((await app.inject(root + '/' + unbound.digest)).statusCode).toBe(404);
    activeOwner = null;
    expect((await app.inject(root)).statusCode).toBe(401);
    expect((await app.inject('/api/v1/applications')).statusCode).toBe(404);
    const wrong = await writeGeneration('wrong-inventory');
    await expect(store.archive.read(owner, wrong.digest)).rejects.toThrow(
      'package_archive_invalid'
    );
    await store.artifacts.close();
  } finally {
    await app.close();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('refuses archive restore into an enterprise or a different personal catalog before staging bytes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-archive-scope-'));
  const db = await SqliteDatabase.open(join(directory, 'test.sqlite'));
  const app = Fastify();
  try {
    const accountId = newEntityId();
    const personalTenant = newEntityId(),
      enterpriseTenant = newEntityId();
    let tenantId = enterpriseTenant;
    const store = await SqliteStandardPluginStore.open(db, async (id) =>
      id === personalTenant
        ? { kind: 'account', id: accountId }
        : id === enterpriseTenant
          ? { kind: 'enterprise', id }
          : { kind: 'account', id: newEntityId() }
    );
    const meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    const artifacts = new ArtifactService(meta, new FsBlobStore(join(directory, 'bytes')));
    const service = new StandardPluginService(store, {
      artifacts,
      authority: { authorize: async () => true }
    });
    const userId = newEntityId();
    app.addHook('onRequest', async (request) => {
      // The Web session has authenticated the account already, but its active resource tenant can differ.
      request.sessionPrincipal = { accountId, user: { id: userId, tenantId } } as NonNullable<
        FastifyRequest['sessionPrincipal']
      >;
    });
    registerStandardPluginRoutes(app, {
      service,
      resolveActor: () => ({ tenantId, subjectId: userId, subjectKind: 'user' })
    });
    const route = '/api/v1/standard-plugins/imports?scope=own';
    const connectorRoute = '/api/v1/standard-plugins/custom-connectors?scope=own';
    const connector = {
      idempotencyKey: 'restore-mcp',
      name: 'Recovered MCP',
      transport: 'streamable-http',
      url: 'https://mcp.example.test/api'
    };
    const payload = {
      format: 'agent-plugins',
      idempotencyKey: 'restore-test',
      files: [
        {
          path: 'plugin.json',
          contentBase64: Buffer.from(
            JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'archived' })
          ).toString('base64')
        }
      ]
    };
    for (const id of [enterpriseTenant, newEntityId()]) {
      tenantId = id;
      expect(
        (await app.inject('/api/v1/standard-plugins/capabilities?scope=own')).json()
      ).toMatchObject({ error: { code: 'personal_plugin_catalog_required' } });
      expect((await app.inject({ method: 'POST', url: route, payload })).statusCode).toBe(403);
      expect(
        (await app.inject({ method: 'POST', url: connectorRoute, payload: connector })).statusCode
      ).toBe(403);
      expect(await artifacts.list(id)).toHaveLength(0);
    }
    tenantId = personalTenant;
    const imported = await app.inject({ method: 'POST', url: route, payload });
    expect(imported.statusCode, imported.body).toBe(200);
    expect(imported.json()).toMatchObject({
      revision: { owner: { kind: 'account', id: accountId } },
      executable: false
    });
    const created = await app.inject({ method: 'POST', url: connectorRoute, payload: connector });
    expect(created.statusCode, created.body).toBe(200);
    expect(created.json().connector).toMatchObject({ status: 'installed_disabled' });
  } finally {
    await app.close();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
