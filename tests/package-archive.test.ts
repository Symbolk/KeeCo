import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { StandardPluginService, SqliteStandardPluginStore } from '@keeco/plugin-platform';
import { registerStandardPluginRoutes } from '../apps/api/src/standard-plugin-import.js';
import { PLUGIN_SCHEMA } from '@keeco/imports';
import { createPool, SqliteDatabase } from '@keeco/storage';
import { loadConfig } from '@keeco/config';
import { applicationCatalogSqliteSchema } from '../packages/app-store/src/application-catalog-schema.js';
import { applicationManifestSqliteSchema } from '../packages/app-store/src/application-manifest-schema.js';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';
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
    async function writeGeneration(
      mode: 'bound' | 'unbound' | 'interrupted' | 'wrong-inventory' | 'wrong-receipt'
    ) {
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
          createdBy: mode === 'wrong-receipt' ? newEntityId() : owner.id,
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
    const wrongReceipt = await writeGeneration('wrong-receipt');
    await store.artifacts.close();
    await db.close();
    db = await SqliteDatabase.open(path);
    store = await storage();
    await store.artifacts.collectGarbage();
    expect((await store.archive.list(owner)).map((r) => r.digest).sort()).toEqual(
      [bound.digest, unbound.digest].sort()
    );
    expect(await store.archive.read(owner, interrupted.digest)).toBeNull();
    expect(await store.archive.read(owner, wrongReceipt.digest)).toBeNull();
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

const databaseConfig = process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml';
for (const engine of ['sqlite', 'postgresql'] as const) {
  it.skipIf(engine === 'postgresql' && !existsSync(databaseConfig))(
    `recovers exact owner-bound single-manifest MCP packages and safe registration hints on ${engine}`,
    async () => {
      const app = Fastify();
      let db: SqliteDatabase | ReturnType<typeof createPool>;
      let close: () => Promise<void>;
      let migrateManifest: () => Promise<void>;
      let migrateCatalog: () => Promise<void>;
      let query: (sql: string, params?: (string | number | null)[]) => Promise<unknown>;
      if (engine === 'sqlite') {
        const directory = await mkdtemp(join(tmpdir(), 'keeco-mcp-archive-'));
        const sqlite = await SqliteDatabase.open(join(directory, 'archive.sqlite'));
        db = sqlite;
        query = (sql, params) => sqlite.query(sql, params);
        migrateCatalog = () =>
          sqlite.migrate('application-catalog', 1, applicationCatalogSqliteSchema);
        migrateManifest = () =>
          sqlite.migrate('application-catalog', 2, applicationManifestSqliteSchema);
        close = async () => {
          await sqlite.close();
          await rm(directory, { recursive: true, force: true });
        };
      } else {
        const config = await loadConfig(databaseConfig);
        const schema = 'archive_' + newEntityId().replaceAll('-', '');
        const pool = createPool(boundedTestDatabase(config.database!, schema), () => {});
        db = pool;
        query = (sql, params) => {
          let n = 0;
          return pool.query(
            sql.replace(/\?/g, () => '$' + ++n),
            params
          );
        };
        await pool.query(`CREATE SCHEMA "${schema}"`);
        migrateCatalog = async () => {
          await pool.query(await readFile('migrations/0395_application_catalog.sql', 'utf8'));
        };
        migrateManifest = async () => {
          await pool.query(await readFile('migrations/0397_application_manifest.sql', 'utf8'));
        };
        close = async () => {
          try {
            await dropTestSchema(pool, schema);
          } finally {
            await pool.end();
          }
        };
      }
      try {
        const owner = {
          kind: engine === 'sqlite' ? ('local-owner' as const) : ('account' as const),
          id: newEntityId()
        };
        const stranger = { ...owner, id: newEntityId() };
        const manifest = '\uFEFF# 真实保存的字节\r\nkey: local.mcp.example\r\n';
        const inventory = [
          { path: 'app.yaml', size: Buffer.byteLength(manifest), digest: sha(manifest) }
        ];
        const digest = sha(JSON.stringify({ format: 'keeco-app-package-v1', files: inventory }));
        const assertEmpty = async () => {
          const archive = await archivedApplicationPackages(db);
          expect(await archive.list(owner)).toEqual([]);
          expect(await archive.read(owner, digest)).toBeNull();
          expect(await archive.mcpRegistrations(owner, digest, [])).toEqual([]);
        };
        await assertEmpty();
        await migrateCatalog();
        await assertEmpty(); // v1 stored only parsed JSON; it cannot establish the original YAML bytes.
        await migrateManifest();
        await query(
          'CREATE TABLE application_installations(id TEXT PRIMARY KEY,app_id TEXT,owner_kind TEXT,owner_id TEXT,record_json TEXT)'
        );
        await query(
          'CREATE TABLE mcp_application_approvals(id TEXT PRIMARY KEY,installation_id TEXT,component_key TEXT,owner_kind TEXT,owner_id TEXT,revision INTEGER,record_json TEXT)'
        );
        const archive = await archivedApplicationPackages(db);
        const application = newEntityId(),
          version = newEntityId(),
          installation = newEntityId();
        await query('INSERT INTO applications VALUES (?,?,?,?,?,?,?,?)', [
          application,
          owner.kind,
          owner.id,
          'sample',
          'external',
          JSON.stringify({ name: 'My MCP' }),
          'owner',
          '2026-01-01'
        ]);
        await query('INSERT INTO application_versions VALUES (?,?,?,?,?,?,?,?,?)', [
          version,
          application,
          '1',
          digest,
          '{}',
          '2026-01-01',
          '2026-01-01',
          null,
          manifest
        ]);
        const otherDigest = sha('a file-bearing inventory');
        await query('INSERT INTO application_versions VALUES (?,?,?,?,?,?,?,?,?)', [
          newEntityId(),
          application,
          '2',
          otherDigest,
          '{}',
          '2026-01-02',
          '2026-01-02',
          null,
          manifest
        ]);
        expect(await archive.list(owner)).toEqual([{ digest, created: '2026-01-01' }]);
        expect(await archive.read(owner, digest)).toEqual({
          files: [{ path: 'app.yaml', base64: Buffer.from(manifest).toString('base64') }]
        });
        expect(await archive.read(owner, otherDigest)).toBeNull();
        expect(await archive.list(stranger)).toEqual([]);
        expect(await archive.read(stranger, digest)).toBeNull();
        expect(await archive.read({ kind: 'enterprise', id: owner.id }, digest)).toBeNull();
        await query('INSERT INTO application_installations VALUES (?,?,?,?,?)', [
          installation,
          application,
          owner.kind,
          owner.id,
          JSON.stringify({ requestedVersionId: version, desiredState: 'enabled' })
        ]);
        async function approve(
          componentKey: string,
          transport: Record<string, unknown>,
          options: { owner?: typeof owner; status?: string } = {}
        ) {
          const id = newEntityId(),
            actor = options.owner ?? owner;
          const row = {
            id,
            owner: actor,
            installationId: installation,
            componentKey,
            versionId: version,
            artifactDigest: digest,
            status: options.status ?? 'approved',
            revision: 1,
            transport,
            sealedCredentials: 'secret',
            tools: ['old.tool'],
            profile: '2025-11-25'
          };
          await query('INSERT INTO mcp_application_approvals VALUES (?,?,?,?,?,?,?)', [
            id,
            installation,
            componentKey,
            actor.kind,
            actor.id,
            1,
            JSON.stringify(row)
          ]);
          return id;
        }
        const standard = await approve('a', {
          kind: 'http',
          url: 'https://public.example/mcp',
          addresses: ['127.0.0.1'],
          allowPrivateNetwork: true
        });
        const privateUrl = await approve('b', {
          kind: 'http',
          url: 'https://private.example/secret/path?key=secret'
        });
        const program = await approve('c', {
          kind: 'stdio',
          executableId: 'reports',
          isolationProfile: 'old-profile'
        });
        const missing = await approve('d', { kind: 'stdio', executableId: 'secret-unregistered' });
        const unsafe = await approve('e', {
          kind: 'http',
          url: 'http://secret:secret@host.example/mcp'
        });
        await approve(
          'f',
          { kind: 'http', url: 'https://revoked.example/mcp' },
          { status: 'revoked' }
        );
        await approve(
          'g',
          { kind: 'http', url: 'https://wrong-owner.example/mcp' },
          { owner: stranger }
        );
        let active = owner;
        app.addHook('onRequest', async (request) => {
          if (active.kind === 'local-owner')
            request.localActor = { ownerId: active.id, userId: 'user', tenantId: 'tenant' };
          else
            request.sessionPrincipal = { accountId: active.id } as NonNullable<
              FastifyRequest['sessionPrincipal']
            >;
        });
        registerPackageArchive(
          app,
          () => archive,
          () => ['reports']
        );
        const route = '/api/v1/standard-plugins/package-archive/' + digest + '/mcp-registrations';
        const result = await app.inject(route);
        expect(result.statusCode, result.body).toBe(200);
        expect(result.headers['cache-control']).toBe('private, no-store');
        expect(result.json()).toEqual([
          {
            id: standard,
            name: 'My MCP',
            transport: 'streamable-http',
            url: 'https://public.example/mcp'
          },
          {
            id: privateUrl,
            name: 'My MCP',
            transport: 'streamable-http',
            origin: 'https://private.example'
          },
          { id: program, name: 'My MCP', transport: 'stdio', command: 'reports' },
          { id: missing, name: 'My MCP', transport: 'stdio' },
          { id: unsafe, name: 'My MCP', transport: 'streamable-http' }
        ]);
        active = stranger;
        expect((await app.inject(route + '?ownerId=' + owner.id)).json()).toEqual([]);
        active = owner;
        await query("UPDATE application_versions SET revoked_at='2026-01-02' WHERE id=?", [
          version
        ]);
        expect((await app.inject(route)).json()).toEqual([]);
        expect(await archive.list(owner)).toEqual([]);
        expect(await archive.read(owner, digest)).toBeNull();
      } finally {
        await app.close();
        await close();
      }
    }
  );
}
