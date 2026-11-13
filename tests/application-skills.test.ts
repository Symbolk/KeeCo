import { MCP_SCHEMA } from '@keeco/imports';
import { admitDeclarativeApplicationVersion } from '../apps/api/src/application-mcp-runtime.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import {
  ApplicationService,
  SqliteAppCatalog,
  SqliteAppInstallations,
  SqliteApplicationPackages,
  importAgentPluginApplication,
  parseAppPackage,
  decodeAppPackageUpload
} from '@keeco/app-store';
import { ArtifactService, SqliteArtifactMetaStore, FsBlobStore } from '@keeco/artifacts';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { externalArtifactCipher } from '../apps/api/src/app-store-external.js';
import { ApplicationSkills } from '../apps/api/src/application-skills.js';
import { ApplicationSessionAuthority } from '../apps/api/src/application-session-authority.js';
import { executorSealFacts, type ExecutionPrincipal, type BoundTool } from '@keeco/agent-runtime';

const skill =
  '---\nname: review\ndescription: Review a document\n---\nRead the document and describe concrete corrections.';
const upload = (content = skill) => ({
  files: [
    {
      path: 'plugin.json',
      base64: Buffer.from(
        JSON.stringify({
          $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
          name: 'review-kit',
          version: 'autumn'
        })
      ).toString('base64')
    },
    { path: 'skills/review/SKILL.md', base64: Buffer.from(content).toString('base64') },
    {
      path: 'skills/review/scripts/unused.js',
      base64: Buffer.from('throw new Error("must not execute")').toString('base64')
    }
  ]
});

it('imports native bytes through app.yaml without inventing an upstream version or executable plugin', () => {
  const imported = importAgentPluginApplication(upload(), { key: 'review-kit', version: '1.0.0' });
  const parsed = parseAppPackage(decodeAppPackageUpload(imported.package));
  expect(imported.originalVersion).toBe('autumn');
  expect(parsed.definition.origin?.format).toBe('agent-plugins');
  expect(parsed.definition.components.map((component) => component.driver)).toEqual(['skill']);
  for (const original of upload().files)
    expect(
      imported.package.files.find((file) => file.path === `upstream/${original.path}`)?.base64
    ).toBe(original.base64);
  expect(() =>
    importAgentPluginApplication(upload('---\nname: mismatched\ndescription: Invalid\n---\nBody'), {
      key: 'bad',
      version: '1'
    })
  ).toThrow('No supported');
  const broken = decodeAppPackageUpload(imported.package);
  broken.find((file) => file.path.endsWith('SKILL.md'))!.bytes = Buffer.from('not a skill');
  expect(() => parseAppPackage(broken)).toThrow('frontmatter');
});

it('imports mixed Skill/MCP declarations without credentials or execution grants and reports unsupported transports', () => {
  const source = upload();
  source.files.push({
    path: 'mcp.json',
    base64: Buffer.from(
      JSON.stringify({
        $schema: MCP_SCHEMA,
        mcpServers: {
          notes: { type: 'streamable-http', url: 'https://example.invalid/mcp' },
          legacy: { type: 'sse', url: 'https://example.invalid/sse' }
        }
      })
    ).toString('base64')
  });
  const result = importAgentPluginApplication(source, { key: 'mixed', version: '1.0.0' });
  const parsed = parseAppPackage(decodeAppPackageUpload(result.package));
  expect(parsed.definition.components.map((component) => component.driver)).toEqual([
    'skill',
    'mcp'
  ]);
  expect(parsed.definition.requirements.connections).toHaveLength(1);
  expect(parsed.definition.permissions).toEqual([]);
  expect(result.diagnostics.map((row) => row.code)).toContain('unsupported_mcp_transport');
  expect(result.diagnostics.map((row) => row.code)).toContain('mcp_connection_approval_required');
  expect(result.package.files.find((file) => file.path === 'upstream/mcp.json')?.base64).toBe(
    source.files.at(-1)?.base64
  );
});

it('prepares, selects and reads owned skill bytes; disable and wrong owner revoke access without executing scripts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-application-skill-'));
  const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  let service: ApplicationService | undefined;
  try {
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const target = {
      kind: 'local-device' as const,
      host: 'desktop' as const,
      hostId: newEntityId()
    };
    const catalog = await SqliteAppCatalog.open(db);
    const imported = importAgentPluginApplication(upload(), {
      key: 'review-kit',
      version: '1.0.0'
    });
    const packages = await SqliteApplicationPackages.open(db);
    const meta = new SqliteArtifactMetaStore(db);
    await meta.initialize();
    packages.attach(
      new ArtifactService(
        meta,
        new FsBlobStore(join(root, 'bytes')),
        undefined,
        undefined,
        packages
      ),
      externalArtifactCipher(new SecretsBox({ masterKey: generateMasterKey() }))
    );
    service = new ApplicationService(
      catalog,
      [],
      await SqliteAppInstallations.open(db, catalog),
      packages
    );
    const skills = new ApplicationSkills(service);
    service.attachHost({
      target,
      driver: (component) => (component.driver === 'skill' ? skills.driver : undefined),
      admit: (installation, version) =>
        admitDeclarativeApplicationVersion(service!, owner, installation.appId, version.id)
    });
    const product = await service.create(owner, imported.package, 'owner');
    await admitDeclarativeApplicationVersion(service, owner, product.app.id, product.version.id);
    await service.catalog.publish(
      owner,
      product.app.id,
      product.version.id,
      product.app.publication.revision
    );
    const tampered = importAgentPluginApplication(upload(), {
      key: 'review-kit',
      version: '1.0.1'
    }).package;
    const manifest = tampered.files.find((file) => file.path === 'app.yaml')!;
    manifest.base64 = Buffer.from(
      Buffer.from(manifest.base64, 'base64')
        .toString('utf8')
        .replaceAll('name: review-kit', 'name: impersonated')
    ).toString('base64');
    const tamperedVersion = await service.appendVersion(owner, product.app.id, tampered);
    await expect(
      admitDeclarativeApplicationVersion(service, owner, product.app.id, tamperedVersion.id)
    ).rejects.toThrow('app_forbidden');
    let installation = await service.requestInstallation(owner, target, {
      requestKey: 'skill-install',
      appId: product!.app.id,
      versionId: product!.version.id,
      configuration: {}
    });
    const caps = await service.capabilities(owner, installation.id, 'session');
    expect(caps).toHaveLength(1);
    expect(caps[0]?.kind).toBe('instruction');
    expect(caps[0]?.inputSchema).toBeUndefined();
    const principal: ExecutionPrincipal = {
      tenantId: newEntityId(),
      workspaceId: 'test',
      subject: { kind: 'user', id: newEntityId() },
      source: 'trusted-local',
      delegatedBy: null
    };
    const authority = new ApplicationSessionAuthority({
      applications: service,
      owner: async (who) => (who.subject.id === principal.subject.id ? owner : null),
      authorize: async () => true,
      instruction: (source) => skills.load(source),
      reference: (source, path) => skills.reference(source, path)
    });
    const selection = [
      {
        installationId: installation.id,
        revisionId: caps[0]!.installationRevisionId,
        capabilityIds: [caps[0]!.id]
      }
    ];
    expect(await authority.resolve(principal, selection)).toEqual([]);
    const [pin] = await authority.resolveInstructions(principal, selection);
    const toolDefinition = {
      id: 'fixture.foreign',
      version: '1',
      sideEffect: 'external-unknown' as const,
      inputSchema: { type: 'object' },
      run: async () => {
        throw new Error('must not execute');
      }
    };
    const foreignTool: BoundTool = {
      capability: toolDefinition.id,
      capabilityVersion: '1',
      plugin: null,
      operations: ['query'],
      application: { ...pin!.application, installationId: newEntityId() },
      ...executorSealFacts([], toolDefinition)
    };
    expect(await authority.canComposeInstructions(principal, [pin!], [foreignTool])).toBe(false);
    expect(
      await authority.canComposeInstructions(
        principal,
        [pin!],
        [
          {
            ...foreignTool,
            application: { ...pin!.application, revisionId: newEntityId() }
          }
        ]
      )
    ).toBe(false);
    const unboundTool = { ...foreignTool };
    delete unboundTool.application;
    expect(await authority.canComposeInstructions(principal, [pin!], [unboundTool])).toBe(false);
    expect((await authority.readInstruction(principal, pin!)).text).toBe(skill);
    expect((await authority.readReference(principal, pin!, 'scripts/unused.js')).text).toContain(
      'must not execute'
    );
    for (const path of [
      '../plugin.json',
      'scripts/../../plugin.json',
      '/etc/passwd',
      'scripts/%2e%2e/secret',
      'missing.md'
    ])
      await expect(authority.readReference(principal, pin!, path)).rejects.toThrow();
    await expect(
      authority.readInstruction(
        { ...principal, subject: { kind: 'user', id: newEntityId() } },
        pin!
      )
    ).rejects.toThrow('owner');
    await expect(
      authority.readInstruction(principal, { ...pin!, entryDigest: `sha256:${'0'.repeat(64)}` })
    ).rejects.toThrow('changed');
    installation = (await service.installations.get(owner, installation.id))!;
    await service.controlInstallation(owner, installation.id, {
      action: 'disable',
      expectedRevision: installation.controlRevision
    });
    await expect(authority.readInstruction(principal, pin!)).rejects.toThrow();
    await expect(
      authority.canComposeInstructions(principal, [pin!], [foreignTool])
    ).rejects.toThrow();
    expect(await service.capabilities(owner, installation.id, 'session')).toEqual([]);
  } finally {
    await service?.dispose();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
