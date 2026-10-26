import { dropTestSchema } from './helpers/bounded-test-database.js';
import { approvePluginFixture } from './helpers/plugin-trust-fixture.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseDisplay } from '@linkeedeck/plugin-contracts';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { createInstallationLifecycleSurface } from '@keeco/execution-plane';
import { createPluginTarget, type InvocationContext } from '@keeco/agent-runtime';
import { assetI18nSchema } from '@keeco/contracts';
import type { ExecutionCommand } from '@keeco/contracts';
import {
  CordisNativeCatalog,
  nativeTextExecutor,
  cordisPluginAuthority
} from '../apps/api/src/cordis-native-text.js';
import { registerCollaborationPluginRoutes } from '../apps/api/src/session-plugins.js';
import {
  resolveSessionPlugins,
  resolveSessionPluginComposition,
  resolveSealedSessionModule
} from '../apps/api/src/cordis-session-binding.js';
import { withSessionExecutions } from '../apps/api/src/cordis-plugin-views.js';
import { nativeExecutorResolver } from '../apps/api/src/cordis-native-executor.js';
import { registerPluginMarketLifecycle } from '../apps/api/src/plugin-market-lifecycle.js';
import { registerAgentPluginRoutes } from '../apps/api/src/agent-plugins.js';
import {
  PluginPlatformService,
  archiveFromEntries,
  createPgSessionPersistencePlugin
} from '@keeco/plugin-platform';
import { bundledPluginCatalog } from '../apps/api/src/bundled-plugin-catalog.js';
import {
  cordisPluginCatalog,
  cordisDisplayDocument
} from '../apps/api/src/cordis-plugin-catalog.js';
import { registerPluginMarketCatalog } from '../apps/api/src/plugin-market-catalog.js';
import { registerPluginMarketOffers } from '../apps/api/src/plugin-market-offers.js';
import { createPlatformRuntime } from '../apps/api/src/runtime.js';
import { buildApp } from '../apps/api/src/app.js';
import {
  textPackageFiles,
  textPackageRegistration
} from '../apps/api/src/first-party-text-package.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

suite('Cordis-only plugin inventory (real Fibers, sealed content and PG)', () => {
  async function setup() {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Test database required');
    const schema = `cordis_catalog_${randomBytes(8).toString('hex')}`;
    const connection = new URL(config.database.connectionString);
    connection.searchParams.set('options', `-c search_path=${schema} -c transaction_timeout=30s`);
    const database = { ...config.database, schema, connectionString: connection.toString() };
    const pool = createPool(database, () => {});
    cleanup.push(async () => {
      await dropTestSchema(pool, schema);
      await pool.end();
    });
    await migrate(pool, 'migrations', schema);
    const root = await mkdtemp(join(tmpdir(), 'keeco-cordis-catalog-'));
    cleanup.push(() => rm(root, { recursive: true, force: true }));
    const runtime = await createPlatformRuntime(100);
    cleanup.push(() => runtime.close());
    runtime.harness.useSessionPersistence(createPgSessionPersistencePlugin({ pool }));
    const lifecycle = createInstallationLifecycleSurface({
      pool,
      bootstrap: runtime.harness,
      role: 'api',
      packageStoreRoot: root
    });
    const platform = new PluginPlatformService(lifecycle.store);
    cleanup.push(() => platform.close());
    const pkg = await platform.registerPackage({
      ...textPackageRegistration,
      tenantId: 'local',
      dependencies: []
    });
    const content = await lifecycle.service.installPackageContent(
      { name: '@keeco/text-tools', version: '1.0.0', trust: 'trusted' },
      archiveFromEntries(textPackageFiles)
    );
    await lifecycle.store.sealContentDigest('local', pkg.id, content.contentDigest);
    await approvePluginFixture(pool, 'local', pkg.id);
    const installation = (
      await platform.install({
        tenantId: 'local',
        packageId: pkg.id,
        scopeKind: 'tenant',
        idempotencyKey: 'text'
      })
    ).installation;
    await lifecycle.service.enable({
      tenantId: 'local',
      installationId: installation.id,
      expectedControlVersion: 1,
      idempotencyKey: 'enable'
    });
    // A protocol package and a metadata-only entry are not Cordis modules.
    for (const [key, manifest] of [
      ['plain-mcp', { mcpServers: { remote: { url: 'https://example.invalid' } } }],
      ['metadata-only', { entries: [{ id: 'fake', name: 'not-code' }] }]
    ] as const) {
      const other = await platform.registerPackage({
        tenantId: 'local',
        sourceNamespace: 'protocol-fixture',
        packageKey: key,
        version: '1.0.0',
        digest: `sha256:${randomBytes(32).toString('hex')}`,
        kind: 'tool',
        trust: 'trusted',
        manifest
      });
      await platform.install({
        tenantId: 'local',
        packageId: other.id,
        scopeKind: 'tenant',
        idempotencyKey: key
      });
    }
    const catalog = (tenantId = 'local') =>
      cordisPluginCatalog({
        tenantId,
        processTenantId: 'local',
        bootstrap: runtime.harness,
        platform: bundledPluginCatalog(runtime.composition.snapshot()),
        store: lifecycle.store,
        pool
      });
    return { pool, database, root, runtime, lifecycle, installation, catalog };
  }

  it('follows the effective installation for new session inputs without expanding selected operations', async () => {
    const s = await setup();
    const options = { pool: s.pool, lifecycle: s.lifecycle, bootstrap: s.runtime.harness };
    const targets = [createPluginTarget([], undefined, [nativeExecutorResolver(options)])];
    const catalog = new CordisNativeCatalog(options, null);
    const readCatalog = async (actor: { tenantId: string; userId: string }) =>
      withSessionExecutions(
        await s.catalog(actor.tenantId),
        await catalog.listPlugins(
          { ...actor, workspaceIds: ['default'], includeAllScopes: false },
          200
        ),
        []
      );
    const principal = {
      tenantId: 'local',
      workspaceId: 'default',
      subject: { kind: 'user' as const, id: 'reader' },
      source: 'http-session' as const,
      delegatedBy: null
    };
    const before = (await s.lifecycle.store.findInstallation('local', s.installation.id))!;
    const selection = {
      installationId: before.id,
      controlVersion: before.effectiveVersion ?? before.controlVersion,
      operations: ['text.normalize']
    };
    const assembly = await resolveSessionPluginComposition(
      options,
      targets,
      principal,
      [selection],
      readCatalog,
      s.runtime.composition
    );
    expect(assembly.composition).toHaveLength(1);
    const sealed = assembly.composition[0]!;
    expect(sealed.native?.installationId).toBe(before.id);
    expect(sealed.entry).not.toHaveProperty('config');
    const registered = await resolveSealedSessionModule(sealed, s.runtime.composition, options);
    expect(registered.plugin.name).toBe('keeco-text-tools');
    expect(registered.id).toBe(sealed.entry.id);
    expect(registered.plugin.inject).toEqual(['tools']);
    const original = await resolveSessionPlugins(
      options,
      targets,
      principal,
      [selection],
      readCatalog
    );
    await s.lifecycle.service.configure({
      tenantId: 'local',
      installationId: before.id,
      expectedControlVersion: before.controlVersion,
      idempotencyKey: 'session-update',
      configurationAsset: '- id: keeco-text-tools\n  config:\n    casing: upper\n'
    });
    const current = (await s.lifecycle.store.findInstallation('local', before.id))!;
    const updated = await resolveSessionPlugins(
      options,
      targets,
      principal,
      [selection],
      readCatalog
    );
    expect(updated[0]?.plugin?.installationControlVersion).toBe(current.effectiveVersion);
    expect(updated[0]?.publicationId).not.toBe(original[0]?.publicationId);
    expect(updated[0]?.operations).toEqual(['text.normalize']);
    expect(original[0]?.plugin?.installationControlVersion).toBe(selection.controlVersion);
    await expect(
      resolveSessionPlugins(options, targets, principal, [
        { ...selection, operations: ['removed.operation'] }
      ])
    ).rejects.toThrow('unavailable');
    await expect(
      resolveSessionPlugins(options, targets, { ...principal, tenantId: 'other' }, [selection])
    ).rejects.toThrow('unavailable');
    await s.lifecycle.service.disable({
      tenantId: 'local',
      installationId: before.id,
      expectedControlVersion: current.controlVersion,
      idempotencyKey: 'session-disable'
    });
    await expect(resolveSessionPlugins(options, targets, principal, [selection])).rejects.toThrow(
      'unavailable'
    );
  });

  it('lists actual core plugins and native entries; excludes protocol packages and metadata-only rows', async () => {
    const s = await setup();
    const documents = await s.catalog();
    expect(documents.some((d) => d.product.packageKey === 'harness.core.llm')).toBe(true);
    expect(documents.some((d) => d.product.packageKey === 'harness.core.tools')).toBe(true);
    expect(documents.some((d) => d.product.packageKey === 'harness.core.loader')).toBe(true);
    expect(documents.some((d) => d.product.packageKey === 'harness.core.sessionPersistence')).toBe(
      true
    );
    expect(documents.find((d) => d.product.packageKey === 'text-tools')?.context.health).toBe(
      'available'
    );
    expect(documents.every((d) => d.product.contracts.includes('cordis.service'))).toBe(true);
    expect(
      documents.some((d) => ['plain-mcp', 'metadata-only'].includes(d.product.packageKey))
    ).toBe(false);
    for (const document of documents) {
      const display = cordisDisplayDocument(document);
      expect(display.schemaVersion).toBe('keeco.plugin.display/v4');
      const { i18n, ...product } = display.product;
      if (i18n) expect(assetI18nSchema.parse(i18n)).toEqual(i18n);
      const core = { ...display, schemaVersion: 'tlaic.plugin.display/v1', product };
      expect(parseDisplay(core)).toEqual(core);
    }
    const foreign = await s.catalog('other');
    expect(foreign).toHaveLength(s.runtime.composition.snapshot().length);
    expect(
      foreign.some(
        (d) =>
          d.product.packageKey.startsWith('harness.core.') || d.product.packageKey === 'text-tools'
      )
    ).toBe(false);
    expect(JSON.stringify(foreign)).not.toContain(s.installation.id);
    expect(JSON.stringify(documents)).not.toContain(s.root);
  });

  it('does not mistake stale durable active associations for loaded Cordis Fibers', async () => {
    const s = await setup();
    await s.runtime.harness.close();
    expect(
      (
        await s.pool.query(
          "SELECT 1 FROM plugin_instance_associations WHERE installation_id=$1 AND state='active'",
          [s.installation.id]
        )
      ).rowCount
    ).toBe(1);
    const documents = await s.catalog();
    expect(documents.find((d) => d.product.packageKey === 'text-tools')?.context.health).toBe(
      'unavailable'
    );
    expect(documents.some((d) => d.product.packageKey.startsWith('harness.core.'))).toBe(false);
  });

  it('uses the same Cordis inventory for list, details and offers without querying legacy package projections', async () => {
    const s = await setup();
    const app = Fastify();
    cleanup.push(() => app.close());
    const legacy = vi.fn(async () => {
      throw new Error('Legacy business catalog must not supply the plugin inventory');
    });
    const options = {
      pool: s.pool,
      resolveActor: () => ({ tenantId: 'local', userId: 'reader' }),
      authorize: async () => true,
      cordis: () => s.catalog()
    };
    registerPluginMarketCatalog(app, options);
    registerPluginMarketOffers(app, { ...options, pluginCatalog: { listPlugins: legacy } });
    const documents = await s.catalog();
    const keys: string[] = [];
    let cursor = '';
    do {
      const r = await app.inject({
        url: `/api/v1/plugin-market/catalog?tenantId=local&pageSize=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      });
      expect(r.statusCode, r.body).toBe(200);
      const b = r.json();
      keys.push(...b.items.map((d: { product: { packageKey: string } }) => d.product.packageKey));
      cursor = b.nextCursor ?? '';
    } while (cursor);
    expect(keys).toEqual(documents.map((d) => d.product.packageKey));
    const detail = await app.inject({
      url: '/api/v1/plugin-market/catalog/entry?tenantId=local&sourceNamespace=keeco&packageKey=text-tools'
    });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().document.context.health).toBe('available');
    expect(detail.json().document.product.documentation).toContain('NFKC');
    expect(detail.json().documentationFiles.map((file: { path: string }) => file.path)).toEqual([
      'README.md',
      'en/README.md',
      'configuration.md',
      'en/configuration.md'
    ]);
    const list = await app.inject({
      url: '/api/v1/plugin-market/offers?tenantId=local&pageSize=200'
    });
    expect(list.statusCode, list.body).toBe(200);
    expect(
      list
        .json()
        .items.map(
          (i: { display: { labels: Record<string, string> } }) => i.display.labels['plugin.key']
        )
        .sort()
    ).toEqual([...keys].sort());
    expect(legacy).not.toHaveBeenCalled();
    const ref = list.json().items[0].latestKnown;
    const offer = await app.inject({
      url: `/api/v1/plugin-market/offers/detail?${new URLSearchParams({ tenantId: 'local', ...ref })}`
    });
    expect(offer.statusCode).toBe(200);
    expect(offer.json().offer.runtimeProvider).toBeUndefined();
    expect(offer.json().offer.interface.allowedOperations).toEqual([]);
  });

  it('serves all application Cordis profile rows through real account authentication and tenant context', async () => {
    const s = await setup();
    await s.runtime.close();
    const { app } = await buildApp(
      configSchema.parse({
        database: s.database,
        identity: { cookieName: s.database.schema },
        artifacts: { directory: s.root },
        logging: { level: 'silent' },
        secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
      })
    );
    cleanup.push(() => app.close());
    const register = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'catalog-reader@example.test', password: 'catalog-password-123' }
    });
    expect(register.statusCode, register.body).toBe(201);
    const cookie = String(register.headers['set-cookie']).split(';')[0]!;
    const contexts = await app.inject({ url: '/api/v1/account/contexts', headers: { cookie } });
    const context = contexts.json().contexts[0];
    const response = await app.inject({
      url: '/api/v1/plugin-market/catalog',
      headers: { cookie, 'x-keeco-context': context.id }
    });
    expect(response.statusCode, response.body).toBe(200);
    const items = response.json().items;
    expect(items.length).toBeGreaterThan(20);
    expect(
      items.some((d: { product: { packageKey: string } }) => d.product.packageKey === 'office')
    ).toBe(true);
    expect(
      items.some((d: { product: { packageKey: string } }) => d.product.packageKey === 'memory')
    ).toBe(true);
    expect(
      items.every(
        (d: { product: { contracts: string[] } }) =>
          d.product.contracts.includes('cordis.service') ||
          d.product.contracts.includes('session-command')
      )
    ).toBe(true);
    const headers = { cookie, 'x-keeco-context': context.id };
    for (const url of ['/api/v1/collaboration-plugins', '/api/runtime/v1/collaboration-plugins']) {
      const sessionCatalog = await app.inject({ url, headers });
      expect(sessionCatalog.statusCode, `${url}: ${sessionCatalog.body}`).toBe(200);
      expect(
        sessionCatalog
          .json()
          .items.map((item: { cordisIdentity: string }) => item.cordisIdentity)
          .sort()
      ).toEqual(
        items
          .filter((item: { product: { contracts: string[] } }) =>
            item.product.contracts.includes('cordis.service')
          )
          .map(
            (item: { product: { sourceNamespace: string; packageKey: string } }) =>
              `cordis:${item.product.sourceNamespace}:${item.product.packageKey}`
          )
          .sort()
      );
      expect(
        sessionCatalog
          .json()
          .items.find((item: { packageKey: string }) => item.packageKey === 'memory')
      ).toMatchObject({
        selectable: true,
        selection: { cordis: { sourceNamespace: 'bundled', packageKey: 'memory' } }
      });
    }
    const memory = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/health',
      headers,
      payload: {}
    });
    expect(memory.statusCode).toBe(404);
    expect(
      items.some((item: { product: { packageKey: string; name: string } }) =>
        /memory-workbench|KeeCoMem\.workbench|@keeco\/memory\/workbench/.test(
          `${item.product.packageKey} ${item.product.name}`
        )
      )
    ).toBe(false);
    for (const url of ['/api/v1/plugins', '/api/self/v1/plugins']) {
      const agentCatalog = await app.inject({ url, headers });
      expect(agentCatalog.statusCode, agentCatalog.body).toBe(200);
      expect(agentCatalog.json().data.length).toBe(
        items.filter((item: { product: { contracts: string[] } }) =>
          item.product.contracts.includes('cordis.service')
        ).length
      );
      expect(
        agentCatalog.json().data.every((item: { cordisIdentity?: string }) => !!item.cordisIdentity)
      ).toBe(true);
    }
  }, 30000);
  it('connects session, Agent and administration reads to the native owner, and market selection to its exact provider', async () => {
    const s = await setup();
    const app = Fastify();
    cleanup.push(() => app.close());
    const nativeOptions = { pool: s.pool, lifecycle: s.lifecycle, bootstrap: s.runtime.harness };
    const catalog = new CordisNativeCatalog(nativeOptions, null);
    const options = {
      pool: s.pool,
      cordis: () => s.catalog(),
      resolveActor: () => ({ tenantId: 'local', userId: 'reader', admin: false }),
      authorize: async () => true
    };
    registerCollaborationPluginRoutes(app, { ...options, workspaceId: 'default', catalog });
    registerAgentPluginRoutes(app, { ...options, catalog });
    registerPluginMarketLifecycle(app, options);
    await s.pool.query(
      `INSERT INTO plugin_market_remote_deployments
        (tenant_id, operation_handle, binding_handle, release_digest, protocol,
         endpoint, observed_state, health)
       VALUES ('local', 'legacy-remote', 'legacy-binding', 'legacy-release',
         'mcp', 'https://example.invalid/mcp', 'active', 'healthy')`
    );
    registerPluginMarketOffers(app, {
      ...options,
      pluginCatalog: catalog,
      cordisExecutionCatalog: true
    });
    const remotes = await app.inject({ url: '/api/v1/plugin-market/remote-deployments' });
    expect(remotes.statusCode, remotes.body).toBe(200);
    expect(remotes.json()).toEqual({ items: [] });
    expect((await s.pool.query('SELECT 1 FROM plugin_market_remote_deployments')).rowCount).toBe(1);
    const session = await app.inject({ url: '/api/runtime/v1/collaboration-plugins' });
    expect(session.statusCode, session.body).toBe(200);
    expect(
      session.json().items.find((item: { pluginKey: string }) => item.pluginKey === 'text-tools')
    ).toMatchObject({
      installationHandle: s.installation.id,
      selectable: true,
      abilities: [{ id: 'text.normalize' }]
    });
    const agent = await app.inject({ url: '/api/v1/plugins' });
    expect(agent.statusCode, agent.body).toBe(200);
    expect(
      agent.json().data.find((item: { pluginKey: string }) => item.pluginKey === 'text-tools')
    ).toMatchObject({ installationHandle: s.installation.id, selectable: true });
    expect(
      agent.json().data.filter((item: { selectable: boolean }) => item.selectable)
    ).toHaveLength(1);
    const admin = await app.inject({ url: '/api/v1/plugin-market/packages?limit=100' });
    expect(admin.statusCode, admin.body).toBe(200);
    expect(
      admin.json().data.every((item: { manifest: { cordis: boolean } }) => item.manifest.cordis)
    ).toBe(true);
    expect(
      admin.json().data.some((item: { pluginKey: string }) => item.pluginKey === 'text-tools')
    ).toBe(true);
    const list = await app.inject({ url: '/api/v1/plugin-market/offers?pageSize=200' });
    expect(list.statusCode, list.body).toBe(200);
    const text = list
      .json()
      .items.find(
        (item: { display: { labels: Record<string, string> } }) =>
          item.display.labels['plugin.key'] === 'text-tools'
      );
    expect(text.contract).toBe('harness.tool.v1');
    const detail = await app.inject({
      url: `/api/v1/plugin-market/offers/detail?${new URLSearchParams(text.latestKnown)}`
    });
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.json().offer.runtimeProvider.installationHandle).toBe(s.installation.id);
  });

  it('binds and invokes real native Cordis bytes through the governed plugin target, refuses stale publications and releases leases', async () => {
    const s = await setup();
    const options = { pool: s.pool, lifecycle: s.lifecycle, bootstrap: s.runtime.harness };
    const catalog = new CordisNativeCatalog(options, null);
    const actor = { tenantId: 'local', userId: 'reader' };
    const view = (
      await catalog.listPlugins({ ...actor, workspaceIds: [], includeAllScopes: false }, 0)
    )[0]!;
    const selection = {
      installationHandle: view.installationHandle,
      projectionDigest: view.projectionDigest,
      componentKey: view.componentKey,
      definitionRevisionDigest: view.definitionRevisionDigest
    };
    const source = await catalog.resolvePackageProviderSource(actor, selection);
    expect(source.providerKind).toBe('package');
    const pkg = (await s.lifecycle.store.findPackage('local', s.installation.packageId))!;
    const generation = s.runtime.harness.installationGeneration(s.installation.id)!;
    const installation = (await s.lifecycle.store.findInstallation('local', s.installation.id))!;
    const authority = cordisPluginAuthority(new PluginPlatformService(s.lifecycle.store), options);
    expect(
      (await authority.listInstallations('local')).find((item) => item.id === installation.id)
        ?.observedState
    ).toBe('active');
    // No write to the legacy observed state masquerades as Host ownership.
    expect(installation.observedState).not.toBe('active');
    const binding = {
      subjectHandle: 'candidate',
      subjectDigest: 'sha256:' + 'a'.repeat(64),
      bindingSlot: 'text',
      installationHandle: installation.id,
      projectionDigest: view.projectionDigest,
      policyReceiptDigest: view.policyReceiptDigest,
      componentKey: view.componentKey,
      descriptorDigest: view.interfaceSchemaDigest,
      endpoint: source.endpoint,
      pluginKey: view.pluginKey,
      providerRevisionHandle: 'provider',
      providerRevisionDigest: 'sha256:' + 'b'.repeat(64),
      allowedOperations: ['text.normalize'],
      protocol: source.protocol
    };
    await catalog.bindPlugin(actor, binding);
    const target = createPluginTarget([nativeTextExecutor(options)]);
    const invocation: InvocationContext = {
      runId: 'native-run',
      callId: 'native-call',
      attemptId: 'native-attempt',
      generation: 1,
      bindingDigest: 'sha256:' + 'c'.repeat(64),
      principal: {
        tenantId: 'local',
        workspaceId: 'default',
        subjectId: actor.userId,
        subjectKind: 'user',
        source: 'http-session'
      },
      modelIdentifier: null,
      modelCatalogId: null,
      modelSemanticDigest: null,
      agentReleaseId: null,
      tool: {
        capability: 'plugin.text-tools',
        capabilityVersion: '1.0.0',
        operations: ['text.normalize'],
        publicationId: generation.publicationId,
        plugin: {
          installationId: installation.id,
          installationControlVersion: installation.controlVersion,
          packageKey: pkg.packageKey,
          packageVersion: pkg.version,
          packageDigest: pkg.digest
        }
      }
    };
    const command: ExecutionCommand = {
      callId: invocation.callId,
      attemptId: invocation.attemptId,
      leaseGeneration: 1,
      capabilityId: 'plugin.text-tools',
      capabilityVersion: '1.0.0',
      input: { operation: 'text.normalize', text: '  ＨＥＬＬＯ   world ', invocation },
      idempotencyKey: 'native-call',
      deadlineMs: 10000,
      authorization: {
        tenantId: 'local',
        workspaceId: 'default',
        subject: actor.userId,
        grants: ['plugin.invoke']
      },
      target: { id: 'plugin-platform', kind: 'local-trusted' }
    };
    const receipt = await target.execute(command);
    expect(receipt, JSON.stringify(receipt)).toMatchObject({
      outcome: 'succeeded',
      output: { text: 'HELLO world' }
    });
    expect(generation.snapshot(false).inFlight).toBe(0);
    await s.lifecycle.service.configure({
      tenantId: 'local',
      installationId: installation.id,
      expectedControlVersion: installation.controlVersion,
      idempotencyKey: 'native-change',
      configurationAsset: '- id: keeco-text-tools\n  config:\n    casing: upper\n'
    });
    await expect(catalog.resolvePackageProviderSource(actor, selection)).rejects.toMatchObject({
      code: 'plugin_provider_conflict'
    });
    expect((await target.execute(command)).outcome).toBe('failed');
    const next = s.runtime.harness.installationGeneration(installation.id)!;
    const currentInstallation = (await s.lifecycle.store.findInstallation(
      'local',
      installation.id
    ))!;
    expect(
      await target.execute({
        ...command,
        input: {
          ...command.input,
          invocation: {
            ...invocation,
            tool: {
              ...invocation.tool!,
              publicationId: next.publicationId,
              plugin: {
                ...invocation.tool!.plugin!,
                installationControlVersion: currentInstallation.controlVersion
              }
            }
          }
        }
      })
    ).toMatchObject({ outcome: 'succeeded', output: { text: 'HELLO WORLD' } });
    await s.runtime.harness.close();
    expect(
      await catalog.listPlugins({ ...actor, workspaceIds: [], includeAllScopes: false }, 0)
    ).toEqual([]);
    expect(
      (await authority.listInstallations('local')).find((item) => item.id === installation.id)
        ?.observedState
    ).toBe('installed');
    expect((await target.execute(command)).outcome).toBe('failed');
    expect(
      await catalog.listPlugins(
        { tenantId: 'other', userId: 'reader', workspaceIds: [], includeAllScopes: false },
        0
      )
    ).toEqual([]);
  });
});
