import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify, { type FastifyInstance } from 'fastify';
import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { ArtifactService, SqliteArtifactMetaStore, FsBlobStore } from '@keeco/artifacts';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { externalArtifactCipher } from '../apps/api/src/app-store-external.js';
import { newEntityId } from '@keeco/ids';
import {
  appContributionSchema,
  appInstallationDetailSchema,
  appDetailSchema,
  type AppOwner
} from '@keeco/contracts';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteAppInstallations,
  SqliteApplicationPackages,
  parseAppDefinitionYaml,
  serializeAppDefinitionYaml
} from '@keeco/app-store';
import { registerApplicationRoutes } from '../apps/api/dist/applications.js';
import { builtInApplicationPackages } from '../packages/plugins/src/composition/application-packages.js';

describe('standard applications authenticated API', () => {
  let directory: string, db: SqliteDatabase, app: FastifyInstance, service: ApplicationService;
  let actor: AppOwner | null;
  let packages: SqliteApplicationPackages;
  const owner: AppOwner = { kind: 'local-owner', id: newEntityId() };
  const host = { kind: 'local-device' as const, host: 'desktop' as const, hostId: newEntityId() };
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'keeco-applications-http-'));
    db = await SqliteDatabase.open(join(directory, 'applications.sqlite'));
    const catalog = await SqliteAppCatalog.open(db);
    packages = await SqliteApplicationPackages.open(db);
    const meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    const artifacts = new ArtifactService(
      meta,
      new FsBlobStore(join(directory, 'bytes')),
      undefined,
      undefined,
      packages
    );
    packages.attach(
      artifacts,
      externalArtifactCipher(new SecretsBox({ masterKey: generateMasterKey() }))
    );
    service = new ApplicationService(
      catalog,
      builtInApplicationPackages(),
      await SqliteAppInstallations.open(db, catalog),
      packages
    );
    actor = owner;
    app = Fastify();
    registerApplicationRoutes(app, {
      service: () => service,
      principal: () => actor,
      target: async () => host,
      publish: (current, principal, appId, versionId, revision) =>
        current.catalog.publish(principal, appId, versionId, revision)
    });
  });
  afterEach(async () => {
    await app.close();
    service.dispose();
    await db.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('inspects without saving, installs a private package directly and reuses identical imports without granting access', async () => {
    const yaml = await readFile(
      new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url),
      'utf8'
    );
    const bundle = { files: [{ path: 'app.yaml', base64: Buffer.from(yaml).toString('base64') }] };
    const inspect = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/packages/inspect',
      payload: bundle
    });
    expect(inspect.statusCode).toBe(200);
    expect(inspect.json().meta.name).toBe('知识库示例');
    expect(await service.catalog.list(owner)).toEqual([]);
    const payload = { package: bundle, requestKey: 'direct-install', configuration: {} };
    const request = () =>
      app.inject({ method: 'POST', url: '/api/v1/applications/installations/package', payload });
    const first = await request();
    expect(first.statusCode).toBe(202);
    const detail = appInstallationDetailSchema.parse(first.json());
    expect(detail.app.visibility).toBe('owner');
    expect(detail.installation).toMatchObject({
      owner,
      target: host,
      effective: null,
      connectionIds: [],
      grantIds: []
    });
    expect((await request()).json().installation.id).toBe(detail.installation.id);
    expect(await service.installations.list(owner)).toHaveLength(1);
    expect(await service.catalog.listVersions(owner, detail.app.id)).toHaveLength(1);
    // A label cannot silently replace retained bytes, even when the package was imported locally.
    payload.package.files[0]!.base64 = Buffer.from(yaml.replace('知识库示例', 'Changed')).toString(
      'base64'
    );
    expect((await request()).statusCode).toBe(409);
    actor = { kind: 'local-owner', id: newEntityId() };
    expect(await service.browse(actor)).toEqual([]);
    actor = null;
    expect((await request()).statusCode).toBe(401);
  });

  it('does not install a local package when the host rejects admission; retry can resume the retained version', async () => {
    await app.close();
    app = Fastify();
    let admitted = false;
    registerApplicationRoutes(app, {
      service: () => service,
      principal: () => actor,
      target: async () => host,
      publish: async (current, principal, appId, versionId, revision) => {
        if (!admitted) throw new Error('Host admission unavailable');
        return current.catalog.publish(principal, appId, versionId, revision);
      }
    });
    const yaml = await readFile(
      new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url),
      'utf8'
    );
    const payload = {
      package: { files: [{ path: 'app.yaml', base64: Buffer.from(yaml).toString('base64') }] },
      requestKey: 'retry-local',
      configuration: {}
    };
    const request = () =>
      app.inject({ method: 'POST', url: '/api/v1/applications/installations/package', payload });
    expect((await request()).statusCode).toBe(503);
    expect(await service.installations.list(owner)).toEqual([]);
    expect(await service.browse(owner)).toEqual([]);
    admitted = true;
    expect((await request()).statusCode).toBe(202);
    expect(await service.catalog.list(owner)).toHaveLength(1);
  });

  it('imports Agent Plugins as canonical bytes without installing, connecting or accepting an unauthenticated request', async () => {
    const payload = {
      key: 'example.plugin',
      version: '1.0.0',
      package: {
        files: [
          {
            path: 'plugin.json',
            base64: Buffer.from(
              JSON.stringify({
                $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
                name: 'hello'
              })
            ).toString('base64')
          },
          {
            path: 'skills/hello/SKILL.md',
            base64: Buffer.from(
              '---\nname: hello\ndescription: Greeting skill\n---\nSay hello'
            ).toString('base64')
          }
        ]
      }
    };
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/imports/agent-plugins',
      payload
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().package.files.map((file: { path: string }) => file.path)).toContain(
      'app.yaml'
    );
    expect(await service.catalog.list(owner)).toEqual([]);
    expect(await service.installations.list(owner)).toEqual([]);
    actor = null;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/applications/imports/agent-plugins',
          payload
        })
      ).statusCode
    ).toBe(401);
  });

  it('initializes and serves all shipped packages without creating an old catalog or install records', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/applications' })).json()).toEqual([]);
    const initialized = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/initialize',
      payload: {}
    });
    expect(initialized.statusCode).toBe(200);
    expect(initialized.json()).toHaveLength(builtInApplicationPackages().length);
    for (const row of initialized.json()) expect(appDetailSchema.safeParse(row).success).toBe(true);
    const ids = initialized.json().map((row: { app: { id: string } }) => row.app.id);
    const repeated = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/initialize',
      payload: {}
    });
    expect(repeated.json().map((row: { app: { id: string } }) => row.app.id)).toEqual(ids);
    const tables = (
      await db.query("SELECT name FROM sqlite_master WHERE type='table'", [])
    ).rows.map((row) => row['name']);
    expect(tables).not.toContain('store_items');
    expect(tables).not.toContain('store_versions');
    expect((await db.query('SELECT id FROM application_installations', [])).rows).toEqual([]);
    const detail = await app.inject({ method: 'GET', url: `/api/v1/applications/${ids[0]}` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual(initialized.json()[0]);
    expect(detail.json()).not.toHaveProperty('item');
    expect(detail.json().version).not.toHaveProperty('manifest');
  });

  it('keeps parallel initialization idempotent across service instances and honors withdrawal', async () => {
    const peer = new ApplicationService(
      await SqliteAppCatalog.open(db),
      builtInApplicationPackages(),
      undefined,
      packages
    );
    try {
      const [a, b] = await Promise.all([service.initialize(owner), peer.initialize(owner)]);
      expect(a.map((row) => row.app.id)).toEqual(b.map((row) => row.app.id));
      const first = a[0]!;
      await service.catalog.withdraw(owner, first.app.id, first.app.publication.revision);
      const after = await peer.initialize(owner);
      expect(after).toHaveLength(builtInApplicationPackages().length - 1);
      expect(after.some((row) => row.app.id === first.app.id)).toBe(false);
    } finally {
      peer.dispose();
    }
  });

  it('separates identity from query/body values and scopes reads to the authenticated owner', async () => {
    const initialized = await service.initialize(owner);
    actor = { kind: 'local-owner', id: newEntityId() };
    const denied = await app.inject({
      method: 'GET',
      url: `/api/v1/applications/${initialized[0]!.app.id}`
    });
    expect(denied.statusCode).toBe(404);
    const spoofed = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/initialize',
      payload: { owner }
    });
    expect(spoofed.statusCode).toBe(400);
    const query = await app.inject({
      method: 'GET',
      url: `/api/v1/applications?ownerId=${owner.id}`
    });
    expect(query.statusCode).toBe(400);
    actor = null;
    expect((await app.inject({ method: 'GET', url: '/api/v1/applications' })).statusCode).toBe(401);
  });

  it('keeps native claims out of contributor commands and creates standard private drafts', async () => {
    const definition = parseAppDefinitionYaml(
      await readFile(new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url), 'utf8')
    );
    const bundle = (value: typeof definition) => ({
      files: [
        {
          path: 'app.yaml',
          base64: Buffer.from(serializeAppDefinitionYaml(value)).toString('base64')
        }
      ]
    });
    const input = { package: bundle(definition), visibility: 'owner' };
    for (const extra of [{ key: 'keeco.forged' }, { kind: 'builtin' }, { kind: 'os' }])
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/applications',
            payload: { ...input, package: bundle({ ...definition, ...extra } as typeof definition) }
          })
        ).statusCode
      ).toBe(403);
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/applications',
      payload: input
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().app.owner).toEqual(owner);
    const contributions = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/contributions'
    });
    expect(contributions.statusCode).toBe(200);
    expect(contributions.json()).toHaveLength(1);
    expect(appContributionSchema.parse(contributions.json()[0])).toEqual(
      created.json().app && { app: created.json().app, versions: [created.json().version] }
    );
    actor = { kind: 'local-owner', id: newEntityId() };
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/applications/contributions' })).json()
    ).toEqual([]);
    actor = owner;
    const version = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/${created.json().app.id}/versions`,
      payload: bundle(definition)
    });
    expect(version.statusCode).toBe(201);
    expect(version.json().definition).toEqual(definition);
    expect((await app.inject({ method: 'GET', url: '/api/v1/applications' })).json()).toEqual([]);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/applications/${created.json().app.id}/versions`,
          payload: { manifest: {}, label: '1', artifactDigest: `sha256:${'a'.repeat(64)}` }
        })
      ).statusCode
    ).toBe(400);
  });

  it('uses a tag for agents and filters real definition content', async () => {
    await service.initialize(owner);
    const results = await app.inject({
      method: 'GET',
      url: '/api/v1/applications?search=%E6%96%87%E6%A1%A3&category=creation'
    });
    expect(results.json().map((row: { app: { key: string } }) => row.app.key)).toContain(
      'keeco.documents'
    );
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/applications?tag=%E6%99%BA%E8%83%BD%E4%BD%93'
        })
      ).json()
    ).toEqual([]);
  });

  it('requires same-origin account writes and stops serving disposed scopes', async () => {
    actor = { kind: 'account', id: newEntityId() };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/applications/initialize',
          payload: {},
          headers: { origin: 'https://foreign.example', host: 'keeco.example' }
        })
      ).statusCode
    ).toBe(403);
    actor = owner;
    service.dispose();
    expect((await app.inject({ method: 'GET', url: '/api/v1/applications' })).statusCode).toBe(503);
  });

  it('persists pending installs, fences controls, and obtains the target from the host', async () => {
    const entry = (await service.initialize(owner)).find((row) => row.app.key === 'keeco.todos')!;
    const input = {
      requestKey: newEntityId(),
      appId: entry.app.id,
      versionId: entry.version.id,
      configuration: {}
    };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/applications/installations',
          payload: { ...input, target: host }
        })
      ).statusCode
    ).toBe(400);
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/installations',
      payload: input
    });
    expect(response.statusCode).toBe(202);
    const id = response.json().id;
    expect(response.json()).toMatchObject({
      owner,
      target: host,
      requestedVersionId: entry.version.id,
      effective: null,
      observedState: 'pending',
      controlRevision: 1,
      connectionIds: [],
      grantIds: []
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/applications/installations',
          payload: input
        })
      ).json().id
    ).toBe(id);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/applications/installations/${id}/configuration`,
          payload: { expectedRevision: 1, configuration: { undeclared: true } }
        })
      ).statusCode
    ).toBe(400);
    const disabled = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/installations/${id}/control`,
      payload: { action: 'disable', expectedRevision: 1 }
    });
    expect(disabled.json()).toMatchObject({
      observedState: 'disabled',
      desiredState: 'disabled',
      controlRevision: 2
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/applications/installations/${id}/control`,
          payload: { action: 'enable', expectedRevision: 1 }
        })
      ).statusCode
    ).toBe(409);
    service.dispose();
    await db.close();
    db = await SqliteDatabase.open(join(directory, 'applications.sqlite'));
    const catalog = await SqliteAppCatalog.open(db);
    packages = await SqliteApplicationPackages.open(db);
    const meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    const artifacts = new ArtifactService(
      meta,
      new FsBlobStore(join(directory, 'bytes')),
      undefined,
      undefined,
      packages
    );
    packages.attach(
      artifacts,
      externalArtifactCipher(new SecretsBox({ masterKey: generateMasterKey() }))
    );
    service = new ApplicationService(
      catalog,
      builtInApplicationPackages(),
      await SqliteAppInstallations.open(db, catalog),
      packages
    );
    const restored = await app.inject({
      method: 'GET',
      url: `/api/v1/applications/installations/${id}`
    });
    expect(restored.json()).toEqual(disabled.json());
    const uninstalling = await app.inject({
      method: 'POST',
      url: `/api/v1/applications/installations/${id}/control`,
      payload: { action: 'uninstall', expectedRevision: 2 }
    });
    expect(uninstalling.json()).toMatchObject({
      desiredState: 'uninstalling',
      observedState: 'uninstalling',
      controlRevision: 3
    });
    actor = { kind: 'local-owner', id: newEntityId() };
    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/applications/installations/${id}` }))
        .statusCode
    ).toBe(404);
  });

  it('reads the exact installed release after withdrawal or revocation, without re-admitting it', async () => {
    const shipped = await service.initialize(owner);
    const entry = shipped.find((row) => row.app.kind === 'builtin')!;
    const contributions = (
      await app.inject({ method: 'GET', url: '/api/v1/applications/contributions' })
    ).json();
    // Shipped external packages can be contributed; the builtin under test cannot.
    expect(contributions.map((row: { app: { id: string } }) => row.app.id)).not.toContain(
      entry.app.id
    );
    const installation = await service.requestInstallation(owner, host, {
      appId: entry.app.id,
      versionId: entry.version.id,
      requestKey: 'detail-snapshot',
      configuration: {}
    });
    const path = `/api/v1/applications/installations/${installation.id}/detail`;
    const before = await app.inject({ method: 'GET', url: path });
    expect(before.statusCode).toBe(200);
    expect(appInstallationDetailSchema.parse(before.json()).version.id).toBe(entry.version.id);
    const withdrawn = await service.catalog.withdraw(
      owner,
      entry.app.id,
      entry.app.publication.revision
    );
    expect(
      (await app.inject({ method: 'GET', url: `/api/v1/applications/${entry.app.id}` })).statusCode
    ).toBe(404);
    const after = await app.inject({ method: 'GET', url: path });
    expect(after.statusCode).toBe(200);
    expect(after.json().version.id).toBe(entry.version.id);
    expect(after.json().app.publication.versionId).toBeNull();
    await service.catalog.revoke(
      owner,
      entry.app.id,
      entry.version.id,
      withdrawn.publication.revision
    );
    const revoked = await app.inject({ method: 'GET', url: path });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().version.revokedAt).not.toBeNull();
    expect(await service.capabilities(owner, installation.id)).toEqual([]);
    actor = { kind: 'local-owner', id: newEntityId() };
    expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
    actor = null;
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/applications/contributions' })).statusCode
    ).toBe(401);
  });

  it('returns app.yaml diagnostics instead of accepting a parallel JSON definition', async () => {
    const yaml = await readFile(
      new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url),
      'utf8'
    );
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/applications',
      payload: {
        visibility: 'owner',
        package: {
          files: [
            {
              path: 'app.yaml',
              base64: Buffer.from(yaml + '\nkey: duplicate\n').toString('base64')
            }
          ]
        }
      }
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('app_manifest_invalid_yaml');
    expect(response.json().error.issues[0].line).toBeGreaterThan(0);
    const definition = parseAppDefinitionYaml(yaml);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/applications',
          payload: { definition, visibility: 'owner' }
        })
      ).statusCode
    ).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/api/v1/applications' })).json()).toEqual([]);
  });

  it('requires app.yaml for creation and every release without accepting metadata overrides', async () => {
    const yaml = await readFile(
      new URL('./fixtures/app-definitions/mcp/app.yaml', import.meta.url),
      'utf8'
    );
    const definition = parseAppDefinitionYaml(yaml);
    const file = { path: 'app.yaml', base64: Buffer.from(yaml).toString('base64') };
    const bundle = { files: [file] };
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/applications',
      payload: { visibility: 'owner', package: bundle }
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().version.appYaml).toBe(yaml);
    expect(created.json().version.definition).toEqual(definition);
    for (const release of [false, true]) {
      const url = release
        ? `/api/v1/applications/${created.json().app.id}/versions`
        : '/api/v1/applications';
      const envelope = (value: object) =>
        release ? value : { visibility: 'owner', package: value };
      for (const path of ['app.yml', 'manifest.json', 'nested/app.yaml']) {
        const response = await app.inject({
          method: 'POST',
          url,
          payload: envelope({ files: [{ ...file, path }] })
        });
        expect(response.statusCode).toBe(400);
        expect(response.json().error.code).toBe('app_manifest_missing');
      }
      for (const extra of [
        { definition },
        { meta: { name: 'Override' } },
        { artifactDigest: `sha256:${'a'.repeat(64)}` }
      ]) {
        const response = await app.inject({
          method: 'POST',
          url,
          payload: { ...envelope(bundle), ...extra }
        });
        expect(response.statusCode).toBe(400);
      }
    }
    const contributions = await service.contributions(owner);
    expect(contributions).toHaveLength(1);
    expect(contributions[0]!.versions).toHaveLength(1);
  });
});
