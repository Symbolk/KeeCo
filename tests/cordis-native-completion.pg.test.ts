import { approvePluginFixture } from './helpers/plugin-trust-fixture.js';
import { randomBytes, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { HarnessBootstrap, createInstallationLifecycleSurface } from '@keeco/execution-plane';
import { PluginPlatformService, archiveFromEntries } from '@keeco/plugin-platform';
import { createPluginTarget, type InvocationContext } from '@keeco/agent-runtime';
import type { ExecutionCommand } from '@keeco/contracts';
import { CordisNativeCatalog } from '../apps/api/src/cordis-native-text.js';
import {
  nativeExecutorResolver,
  nativePluginKey,
  ownedNativePlugin
} from '../apps/api/src/cordis-native-executor.js';
import { CordisNativeManagement } from '../apps/api/src/cordis-native-management.js';
import { cordisPluginCatalog } from '../apps/api/src/cordis-plugin-catalog.js';
import { cordisSessionItems } from '../apps/api/src/cordis-plugin-views.js';
import { registerPluginMarketLifecycle } from '../apps/api/src/plugin-market-lifecycle.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
const hash = 'sha256:' + 'a'.repeat(64);
const source = `export default { name: 'math', inject: ['tools'], apply(ctx, config = {}) {
  if (config.factor !== undefined && typeof config.factor !== 'number') throw new Error('invalid factor');
  ctx.tools.register({ name: 'calculate', description: 'Multiply a number', sideEffect: 'none',
    parameters: { type: 'object', properties: { value: { type: 'number', minimum: 0 } }, required: ['value'], additionalProperties: false },
    output: { schema: { type: 'number' }, render: (_, value) => [{ type: 'text', text: String(value) }] },
    async execute(args, exec) { if (exec.authority?.tenantId !== 'test' || exec.authority?.idempotencyKey !== 'run:call' || !Object.isFrozen(exec.authority)) throw new Error('missing host authority'); return args.value * (config.factor ?? 2); } });
  ctx.tools.register({ name: 'mirror', description: 'Return structured values', sideEffect: 'none',
    parameters: { type: 'object', properties: { values: { type: 'array', items: { type: 'boolean' } }, email: { type: 'string', format: 'email' } }, required: ['values'], additionalProperties: false },
    output: { schema: { type: 'array', items: { type: 'boolean' } }, render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args) { return args.values; } });
  ctx.tools.register({ name: 'wait', description: 'Cooperative cancellation', sideEffect: 'none', parameters: { type: 'object', additionalProperties: false },
    output: { schema: { type: 'null' }, render: () => [] }, async execute(args, exec) { await new Promise((_, reject) => { if (exec.signal.aborted) reject(new Error('aborted')); else exec.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }); }); return null; } });
  ctx.tools.register({ name: 'unknown', description: 'Unknown external result', parameters: { type: 'object', additionalProperties: false },
    output: { schema: { type: 'null' }, render: () => [] }, async execute() { throw new Error('external receipt lost'); } });
} };`;

suite('generic Cordis installation business and management closure', () => {
  async function setup() {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Test PostgreSQL required');
    const schema = `cordis_completion_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    cleanup.push(async () => {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pool.end();
    });
    await migrate(pool, 'migrations', schema);
    const root = await mkdtemp(join(tmpdir(), 'cordis-completion-'));
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'completion' });
    cleanup.push(() => bootstrap.close());
    const lifecycle = createInstallationLifecycleSurface({
      pool,
      bootstrap,
      role: 'api',
      packageStoreRoot: root
    });
    const platform = new PluginPlatformService(lifecycle.store);
    cleanup.push(() => platform.close());
    const pkg = await platform.registerPackage({
      tenantId: 'test',
      sourceNamespace: 'fixtures',
      packageKey: '@fixtures/math',
      version: '1.0.0',
      digest: `sha256:${createHash('sha256').update(source).digest('hex')}`,
      kind: 'tool',
      trust: 'trusted',
      manifest: { entries: [{ id: 'math', name: '@fixtures/math' }] }
    });
    const content = await lifecycle.service.installPackageContent(
      { name: '@fixtures/math', version: '1.0.0', trust: 'trusted' },
      archiveFromEntries([
        { path: 'index.js', bytes: Buffer.from(source) },
        {
          path: 'package.json',
          bytes: Buffer.from(
            JSON.stringify({
              name: '@fixtures/math',
              version: '1.0.0',
              type: 'module',
              main: 'index.js'
            })
          )
        }
      ])
    );
    await lifecycle.store.sealContentDigest('test', pkg.id, content.contentDigest);
    await approvePluginFixture(pool, 'test', pkg.id);
    const options = { pool, bootstrap, lifecycle };
    const catalog = new CordisNativeCatalog(options, null);
    const management = new CordisNativeManagement(options, platform);
    const actor = { tenantId: 'test', userId: 'admin' };
    const install = async (key: string, asset = '[]') => {
      let packageId = pkg.id;
      if (key === 'second') {
        const other = await platform.registerPackage({
          tenantId: 'test',
          sourceNamespace: 'fixtures',
          packageKey: '@fixtures/other',
          version: '1.0.0',
          digest: 'sha256:' + 'b'.repeat(64),
          kind: 'tool',
          trust: 'trusted',
          manifest: { entries: [{ id: 'math', name: '@fixtures/other' }] }
        });
        const bytes = await lifecycle.service.installPackageContent(
          { name: '@fixtures/other', version: '1.0.0', trust: 'trusted' },
          archiveFromEntries([
            { path: 'index.js', bytes: Buffer.from(source) },
            {
              path: 'package.json',
              bytes: Buffer.from(
                JSON.stringify({
                  name: '@fixtures/other',
                  version: '1.0.0',
                  type: 'module',
                  main: 'index.js'
                })
              )
            }
          ])
        );
        await lifecycle.store.sealContentDigest('test', other.id, bytes.contentDigest);
        await approvePluginFixture(pool, 'test', other.id);
        packageId = other.id;
      }
      const item = (
        await platform.install({
          tenantId: 'test',
          packageId,
          scopeKind: 'tenant',
          idempotencyKey: key
        })
      ).installation;
      await lifecycle.service.enable({
        tenantId: 'test',
        installationId: item.id,
        expectedControlVersion: item.controlVersion,
        idempotencyKey: `${key}-enable`,
        configurationAsset: asset
      });
      return (await lifecycle.store.findInstallation('test', item.id))!;
    };
    const target = createPluginTarget([], 'plugin-platform', [nativeExecutorResolver(options)]);
    const command = async (
      id: string,
      operation = 'calculate',
      args: Record<string, unknown> = { value: 3 }
    ): Promise<ExecutionCommand> => {
      const owned = (await ownedNativePlugin(options, 'test', id))!;
      const key = nativePluginKey(id);
      const capability = target.describeCapability!(`plugin.${key}`)!;
      const invocation: InvocationContext = {
        runId: 'run',
        callId: 'call',
        attemptId: 'attempt',
        generation: 1,
        bindingDigest: hash,
        principal: {
          tenantId: 'test',
          workspaceId: 'default',
          subjectId: 'admin',
          subjectKind: 'user',
          source: 'http-session'
        },
        modelIdentifier: null,
        modelCatalogId: null,
        modelSemanticDigest: null,
        agentReleaseId: null,
        tool: {
          capability: capability.id,
          capabilityVersion: capability.version,
          operations: [operation],
          publicationId: owned.generation.publicationId,
          plugin: {
            installationId: id,
            installationControlVersion: owned.installation.effectiveVersion!,
            packageKey: owned.pkg.packageKey,
            packageVersion: owned.pkg.version,
            packageDigest: owned.pkg.digest,
            provider: {
              kind: 'package',
              protocol: 'builtin',
              sourceId: id,
              sourceRevisionId: hash,
              sourceRevisionDigest: hash,
              providerRevisionId: hash,
              providerRevisionDigest: hash,
              definitionRevisionDigest: hash,
              interfaceSchemaDigest: hash,
              policyDigest: hash
            }
          }
        }
      };
      return {
        callId: 'call',
        attemptId: 'attempt',
        leaseGeneration: 1,
        capabilityId: capability.id,
        capabilityVersion: capability.version,
        input: { operation, arguments: args, invocation },
        idempotencyKey: 'call',
        deadlineMs: 10000,
        authorization: {
          tenantId: 'test',
          workspaceId: 'default',
          subject: 'admin',
          grants: ['plugin.invoke']
        },
        target: { id: 'plugin-platform', kind: 'local-trusted' }
      };
    };
    return { ...options, platform, pkg, catalog, actor, management, install, target, command };
  }

  it('a rejected configure consumes only the operation CAS and preserves an already bound call', async () => {
    const s = await setup();
    const item = await s.install('rejected-config');
    const command = await s.command(item.id);
    const before = (await s.lifecycle.store.findInstallation('test', item.id))!;
    await expect(
      s.lifecycle.service.configure({
        tenantId: 'test',
        installationId: item.id,
        expectedControlVersion: before.controlVersion,
        idempotencyKey: 'bad-config',
        configurationAsset: '- id: math\n  config:\n    factor: invalid\n'
      })
    ).rejects.toMatchObject({ fact: { code: 'entry-unresolvable' } });
    const after = (await s.lifecycle.store.findInstallation('test', item.id))!;
    expect(after.controlVersion).toBeGreaterThan(before.controlVersion);
    expect(after.effectiveVersion).toBe(before.effectiveVersion);
    expect(await s.target.execute(command)).toMatchObject({ outcome: 'succeeded' });
  });

  it('failed version candidates preserve package and desired/effective configuration; disabled upgrades stay disabled', async () => {
    const s = await setup();
    const item = await s.install('version-failure', '- id: math\n  config:\n    factor: 3\n');
    const register = async (version: string, code: string) => {
      const pkg = await s.platform.registerPackage({
        tenantId: 'test',
        sourceNamespace: 'fixtures',
        packageKey: '@fixtures/math',
        version,
        digest:
          'sha256:' +
          createHash('sha256')
            .update(code + version)
            .digest('hex'),
        kind: 'tool',
        trust: 'trusted',
        manifest: { entries: [{ id: 'math', name: '@fixtures/math' }] }
      });
      const content = await s.lifecycle.service.installPackageContent(
        { name: '@fixtures/math', version, trust: 'trusted' },
        archiveFromEntries([
          { path: 'index.js', bytes: Buffer.from(code) },
          {
            path: 'package.json',
            bytes: Buffer.from(
              JSON.stringify({ name: '@fixtures/math', version, type: 'module', main: 'index.js' })
            )
          }
        ])
      );
      await s.lifecycle.store.sealContentDigest('test', pkg.id, content.contentDigest);
      await approvePluginFixture(s.pool, 'test', pkg.id);
      return pkg;
    };
    const bad = await register(
      '2.0.0',
      "export default {name:'bad', apply(){throw new Error('cannot activate')}}"
    );
    await expect(
      s.lifecycle.service.changeVersion({
        tenantId: 'test',
        installationId: item.id,
        targetPackageId: bad.id,
        expectedControlVersion: item.controlVersion,
        idempotencyKey: 'bad-version',
        configurationAsset: '[]'
      })
    ).rejects.toMatchObject({ fact: { code: 'entry-unresolvable' } });
    expect((await s.lifecycle.store.findInstallation('test', item.id))!.packageId).toBe(s.pkg.id);
    expect(await s.lifecycle.service.readConfigurationAsset(item.id, 'desired')).toContain(
      'factor: 3'
    );
    expect(await s.lifecycle.service.readConfigurationAsset(item.id, 'effective')).toContain(
      'factor: 3'
    );
    expect(await s.target.execute(await s.command(item.id))).toMatchObject({
      outcome: 'succeeded',
      output: { value: 9 }
    });
    const current = (await s.lifecycle.store.findInstallation('test', item.id))!;
    await s.lifecycle.service.disable({
      tenantId: 'test',
      installationId: item.id,
      expectedControlVersion: current.controlVersion,
      idempotencyKey: 'version-disable'
    });
    const disabled = (await s.lifecycle.store.findInstallation('test', item.id))!;
    const good = await register('3.0.0', source);
    const request = {
      tenantId: 'test',
      installationId: item.id,
      targetPackageId: good.id,
      expectedControlVersion: disabled.controlVersion,
      idempotencyKey: 'disabled-upgrade'
    };
    const changed = await s.lifecycle.service.changeVersion(request);
    expect(changed.kind).toBe('applied');
    expect(await s.lifecycle.service.changeVersion(request)).toEqual(changed);
    expect(await s.lifecycle.store.findInstallation('test', item.id)).toMatchObject({
      packageId: good.id,
      desiredState: 'disabled'
    });
    expect(s.bootstrap.installationGeneration(item.id)).toBeUndefined();
  });

  it('discovers non-text tools and executes exact schemas, scalar/array outputs and isolated installations', async () => {
    const s = await setup();
    const first = await s.install('first');
    const second = await s.install('second', '- id: math\n  config:\n    factor: 4\n');
    const views = await s.catalog.listPlugins(
      { ...s.actor, workspaceIds: [], includeAllScopes: false },
      0
    );
    expect(views).toHaveLength(2);
    expect(new Set(views.map((v) => v.pluginKey)).size).toBe(2);
    expect(
      await s.target.execute(await s.command(first.id, 'mirror', { values: [], email: 'invalid' }))
    ).toMatchObject({ outcome: 'failed' });
    expect(
      await s.target.execute(
        await s.command(first.id, 'mirror', { values: [], email: 'a@example.com' })
      )
    ).toMatchObject({ outcome: 'succeeded' });
    const view = views.find((v) => v.installationHandle === first.id)!;
    const provider = await s.catalog.resolvePackageProviderSource(s.actor, view);
    expect(provider.operations).toEqual(['calculate', 'mirror', 'unknown', 'wait']);
    const docs = await cordisPluginCatalog({
      tenantId: 'test',
      processTenantId: 'test',
      platform: [],
      bootstrap: s.bootstrap,
      pool: s.pool,
      store: s.lifecycle.store
    });
    expect(
      cordisSessionItems(docs, views)
        .filter((v) => v.selectable)
        .map((v) => v.installationHandle)
        .sort()
    ).toEqual([first.id, second.id].sort());
    expect(await s.target.execute(await s.command(first.id))).toMatchObject({
      outcome: 'succeeded',
      output: { value: 6 }
    });
    expect(await s.target.execute(await s.command(second.id))).toMatchObject({
      outcome: 'succeeded',
      output: { value: 12 }
    });
    expect(
      await s.target.execute(await s.command(first.id, 'mirror', { values: [true, false] }))
    ).toMatchObject({ outcome: 'succeeded', output: { value: [true, false] } });
    expect(
      await s.target.execute(await s.command(first.id, 'calculate', { value: -1 }))
    ).toMatchObject({ outcome: 'failed' });
    expect(
      await s.target.execute(
        await s.command(first.id, 'calculate', { value: 1, tenantId: 'foreign' })
      )
    ).toMatchObject({ outcome: 'failed' });
    expect(
      await s.catalog.listPlugins(
        { tenantId: 'foreign', userId: 'admin', workspaceIds: [], includeAllScopes: false },
        0
      )
    ).toEqual([]);
    expect(s.bootstrap.installationGeneration(first.id)!.snapshot(false).inFlight).toBe(0);
    await s.pool.query("UPDATE plugin_packages SET trust='untrusted' WHERE id=$1", [s.pkg.id]);
    expect(await ownedNativePlugin(s, 'test', first.id)).toBeNull();
    await expect(
      s.management.validate(s.actor, first.id, { configurationAsset: '[]' })
    ).rejects.toMatchObject({ fact: { code: 'policy-rejected' } });
  });

  it('switches configuration, rejects stale bindings, preserves a good generation after bad activation, and releases canceled calls', async () => {
    const s = await setup();
    const item = await s.install('hot');
    const old = await s.command(item.id);
    const next = await s.management.change(
      s.actor,
      item.id,
      'configure',
      item.controlVersion,
      'switch',
      { configurationAsset: '- id: math\n  config:\n    factor: 5\n' }
    );
    expect(next.applyOutcome).toBe('applied');
    expect(await s.target.execute(old)).toMatchObject({ outcome: 'failed' });
    expect(await s.target.execute(await s.command(item.id))).toMatchObject({
      output: { value: 15 }
    });
    await expect(
      s.management.change(s.actor, item.id, 'configure', next.configuration.controlVersion, 'bad', {
        configurationAsset: '- id: math\n  config:\n    factor: wrong\n'
      })
    ).rejects.toThrow();
    // Failed intent advances management version but keeps the serving generation.
    expect(await s.target.execute(await s.command(item.id))).toMatchObject({
      outcome: 'succeeded',
      output: { value: 15 }
    });
    const controller = new AbortController();
    const pending = s.target.execute(await s.command(item.id, 'wait', {}), {
      signal: controller.signal
    });
    await expect
      .poll(() => s.bootstrap.installationGeneration(item.id)!.snapshot(false).inFlight)
      .toBe(1);
    controller.abort();
    expect(await pending).toMatchObject({ outcome: 'canceled' });
    expect(s.bootstrap.installationGeneration(item.id)!.snapshot(false).inFlight).toBe(0);
    expect(await s.target.execute(await s.command(item.id, 'unknown', {}))).toMatchObject({
      outcome: 'external-unknown'
    });
  });

  it('serves actual installation/configuration lifecycle via both UI routes with compile-only validation and admin/CAS enforcement', async () => {
    const s = await setup();
    const app = Fastify();
    cleanup.push(() => app.close());
    registerPluginMarketLifecycle(app, {
      pool: s.pool,
      authorize: async () => true,
      resolveActor: () => s.actor,
      authorizeNative: async (req) => req.headers['x-admin'] === 'yes',
      nativeManagement: s.management,
      cordis: () =>
        cordisPluginCatalog({
          tenantId: 'test',
          processTenantId: 'test',
          platform: [],
          bootstrap: s.bootstrap,
          pool: s.pool,
          store: s.lifecycle.store
        })
    });
    const headers = { 'x-admin': 'yes', 'idempotency-key': 'install' };
    const choices = await app.inject({ url: '/api/v1/plugin-market/installable' });
    expect(choices.json().data).toHaveLength(1);
    const installed = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/installations',
      headers,
      payload: { releaseHandle: `native:${s.pkg.id}`, scope: { kind: 'tenant' } }
    });
    expect(installed.statusCode, installed.body).toBe(200);
    const id = installed.json().installationHandle as string;
    const query = `?installationHandle=${id}&pluginKey=${nativePluginKey(id)}`;
    const denied = await app.inject({ url: '/api/self/v1/plugin/configurations' + query });
    expect(denied.statusCode).toBe(403);
    const view = (
      await app.inject({ url: '/api/v1/plugin-market/configurations' + query, headers })
    ).json();
    expect(view.configuration.controlVersion).toBe(1);
    const before = await s.pool.query(
      'SELECT COUNT(*)::int AS count FROM plugin_configuration_revisions'
    );
    const valid = await app.inject({
      method: 'POST',
      url: '/api/self/v1/plugin/configurations/validate' + query,
      headers,
      payload: { values: { configurationAsset: '- id: math\n  config:\n    factor: 6\n' } }
    });
    expect(valid.statusCode, valid.body).toBe(200);
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/configurations/validate' + query,
      headers,
      payload: { values: { configurationAsset: 'not-a-list' } }
    });
    expect(invalid.statusCode, invalid.body).toBe(422);
    expect(
      (await s.pool.query('SELECT COUNT(*)::int AS count FROM plugin_configuration_revisions')).rows
    ).toEqual(before.rows);
    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/configurations' + query,
      headers: { ...headers, 'idempotency-key': 'save' },
      payload: {
        expectedControlVersion: 1,
        values: { configurationAsset: '- id: math\n  config:\n    factor: 6\n' }
      }
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().applyOutcome).toBe('pending');
    const enabled = await s.management.change(
      s.actor,
      id,
      'enable',
      saved.json().configuration.controlVersion,
      'enable'
    );
    expect(enabled.applyOutcome).toBe('applied');
    expect(await s.target.execute(await s.command(id))).toMatchObject({ output: { value: 18 } });
    const listed = (await app.inject({ url: '/api/v1/plugin-market/packages', headers })).json()
      .data;
    expect(
      listed.find((row: { installationHandle: string }) => row.installationHandle === id)
    ).toMatchObject({ managedBy: 'cordis-native', native: { desiredState: 'enabled' } });
    await expect(
      s.management.change(s.actor, id, 'configure', 1, 'stale', { configurationAsset: '[]' })
    ).rejects.toThrow();
    await expect(
      s.management.uninstall(s.actor, id, enabled.configuration.controlVersion)
    ).rejects.toThrow();
    const disabled = await s.management.change(
      s.actor,
      id,
      'disable',
      enabled.configuration.controlVersion,
      'disable'
    );
    const removed = await app.inject({
      method: 'POST',
      url: '/api/v1/plugin-market/native/uninstall',
      headers,
      payload: {
        installationHandle: id,
        expectedControlVersion: disabled.configuration.controlVersion
      }
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(s.target.describeCapability!(`plugin.${nativePluginKey(id)}`)).toBeNull();
  });
});
