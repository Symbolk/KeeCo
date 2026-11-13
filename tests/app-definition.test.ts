import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import {
  appDefinitionSchema,
  appJsonSchemaSchema,
  appPackagePathSchema,
  runtimeModuleDefinitionSchema,
  appInstallationSchema,
  appConnectionSchema,
  type AppDefinition
} from '@keeco/contracts';
import { parseAppDefinitionYaml, serializeAppDefinitionYaml } from '@keeco/app-store';

const source = (name: string) =>
  readFile(new URL(`./fixtures/app-definitions/${name}/app.yaml`, import.meta.url), 'utf8');

describe('standard application declaration', () => {
  it('keeps product placement independent of component drivers and agent tags', async () => {
    const mcp = parseAppDefinitionYaml(await source('mcp'));
    const codex = parseAppDefinitionYaml(await source('codex'));
    expect(mcp.kind).toBe(codex.kind);
    expect(mcp.components[0]!.driver).not.toBe(codex.components[0]!.driver);
    expect(codex.meta.tags).toContain('智能体');
    for (const kind of ['mcp', 'skill', 'plugin', 'agent'])
      expect(appDefinitionSchema.safeParse({ ...mcp, kind }).success).toBe(false);
  });
  it('separates pending installation from an effective version and rejects credential-bearing connections', () => {
    const now = new Date().toISOString();
    const installation = {
      id: newEntityId(),
      appId: newEntityId(),
      owner: { kind: 'local-owner', id: newEntityId() },
      target: { kind: 'local-device', host: 'desktop', hostId: newEntityId() },
      effective: null,
      requestedVersionId: newEntityId(),
      configuration: {},
      connectionIds: [],
      grantIds: [],
      desiredState: 'enabled',
      observedState: 'pending',
      failure: null,
      controlRevision: 1,
      createdAt: now,
      updatedAt: now
    };
    expect(appInstallationSchema.safeParse(installation).success).toBe(true);
    expect(
      appInstallationSchema.safeParse({ ...installation, observedState: 'ready' }).success
    ).toBe(false);
    const connection = {
      id: newEntityId(),
      installationId: installation.id,
      key: 'account',
      adapter: 'mcp',
      authority: { service: 'protocol-mcp', reference: 'provider-reference', revision: '1' },
      configuration: {},
      state: 'connected',
      revision: 1,
      createdAt: now,
      updatedAt: now
    };
    expect(appConnectionSchema.safeParse(connection).success).toBe(true);
    expect(
      appConnectionSchema.safeParse({ ...connection, apiKey: 'must-not-cross-this-boundary' })
        .success
    ).toBe(false);
  });
  it.each(['documents', 'mcp', 'codex'])(
    'round-trips the %s definition without creating identity or authorization',
    async (name) => {
      const app = parseAppDefinitionYaml(await source(name));
      expect(parseAppDefinitionYaml(serializeAppDefinitionYaml(app))).toEqual(app);
      expect(app).not.toHaveProperty('id');
      expect(app).not.toHaveProperty('owner');
      expect(app).not.toHaveProperty('grants');
    }
  );
  it.each([
    [
      'component reference',
      (app: AppDefinition) => {
        app.components = [];
      }
    ],
    [
      'permission reference',
      (app: AppDefinition) => {
        app.permissions = [];
      }
    ],
    [
      'duplicate components',
      (app: AppDefinition) => {
        app.components.push(app.components[0]!);
      }
    ],
    [
      'duplicate entrypoints',
      (app: AppDefinition) => {
        app.entrypoints.push(app.entrypoints[0]!);
      }
    ],
    [
      'connection adapter',
      (app: AppDefinition) => {
        app.requirements.connections[0]!.adapter = 'mcp';
      }
    ],
    [
      'session reference',
      (app: AppDefinition) => {
        app.entrypoints = [
          { key: 'use', title: 'Use', action: 'use-in-session', capabilityKeys: ['missing'] }
        ];
      }
    ]
  ] as const)('rejects an invalid %s before loading any driver', async (_, change) => {
    const app = parseAppDefinitionYaml(await source('codex'));
    change(app);
    expect(appDefinitionSchema.safeParse(app).success).toBe(false);
  });
  it('does not turn discovery or a resource into an executable action', async () => {
    for (const name of ['mcp', 'documents']) {
      const app = parseAppDefinitionYaml(await source(name));
      app.entrypoints = [
        { key: 'run', title: 'Run', action: 'run', capabilityKey: app.capabilities[0]!.key }
      ];
      expect(appDefinitionSchema.safeParse(app).success).toBe(false);
    }
  });
  it('refuses ambiguous dependency versions and duplicate discovery exports', async () => {
    const app = parseAppDefinitionYaml(await source('mcp'));
    const appId = newEntityId();
    app.dependencies = [
      { appId, versionId: newEntityId() },
      { appId, versionId: newEntityId() }
    ];
    expect(appDefinitionSchema.safeParse(app).success).toBe(false);
    app.dependencies = [];
    const selector = app.capabilities[0]!;
    if (selector.kind !== 'discovery') throw new Error('Missing fixture selector');
    selector.exports = { mode: 'allowlist', names: ['search', 'search'] };
    expect(appDefinitionSchema.safeParse(app).success).toBe(false);
  });
  it('rejects supplied ownership, installation state and nested applications', async () => {
    const app = parseAppDefinitionYaml(await source('documents'));
    for (const addition of [
      { owner: { id: newEntityId() } },
      { installationId: newEntityId() },
      { children: [app] }
    ])
      expect(appDefinitionSchema.safeParse({ ...app, ...addition }).success).toBe(false);
    expect(
      appDefinitionSchema.safeParse({
        ...app,
        components: [{ key: 'loop', driver: 'agent-loop', entry: 'loop.js' }]
      }).success
    ).toBe(false);
    expect(
      runtimeModuleDefinitionSchema.parse({
        schemaVersion: 1,
        key: 'loop',
        version: '1',
        extensionPoint: 'agent-loop',
        entry: 'loop.js',
        compatibility: { hostApi: '1' }
      }).extensionPoint
    ).toBe('agent-loop');
  });
  it.each(['/etc/passwd', '../entry.js', 'a/../b', 'C:/entry.js', 'a\\b', 'a/%2e%2e/b', 'a//b'])(
    'rejects unsafe package path %s',
    (path) => {
      expect(appPackagePathSchema.safeParse(path).success).toBe(false);
    }
  );
  it('rejects duplicate YAML keys, aliases, oversized input and non-JSON schemas', async () => {
    const yaml = await source('documents');
    expect(() => parseAppDefinitionYaml(yaml + '\nkey: replacement')).toThrow();
    expect(() => parseAppDefinitionYaml('schemaVersion: &v 1\nkey: *v')).toThrow();
    expect(() => parseAppDefinitionYaml(' '.repeat(1024 * 1024 + 1))).toThrow(/1 MiB/);
    const cycle: Record<string, unknown> = {};
    cycle['cycle'] = cycle;
    expect(appJsonSchemaSchema.safeParse(cycle).success).toBe(false);
    expect(appJsonSchemaSchema.safeParse({ value: () => 1 }).success).toBe(false);
  });
  it('uses the same YAML 1.2 scalar semantics for every package', async () => {
    const yaml = (await source('mcp')).replace('name: Example', 'name: yes');
    expect(parseAppDefinitionYaml(yaml).meta.publisher.name).toBe('yes');
    expect(parseAppDefinitionYaml('%YAML 1.2\n---\n' + yaml)).toEqual(parseAppDefinitionYaml(yaml));
    expect(() => parseAppDefinitionYaml('%YAML 1.1\n---\n' + yaml)).toThrowError(
      expect.objectContaining({
        code: 'app_manifest_invalid_yaml',
        message: 'app.yaml requires YAML 1.2'
      })
    );
  });
  it('rejects multiple documents and custom tags rather than interpreting another declaration', async () => {
    const yaml = await source('mcp');
    for (const candidate of [
      yaml + '\n---\n' + yaml,
      yaml.replace('kind: external', 'kind: !product external')
    ])
      expect(() => parseAppDefinitionYaml(candidate)).toThrowError(
        expect.objectContaining({ code: 'app_manifest_invalid_yaml' })
      );
  });
});
