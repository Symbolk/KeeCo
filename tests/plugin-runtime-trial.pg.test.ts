import { randomBytes } from 'node:crypto';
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
import {
  textPackageFiles,
  textPackageRegistration,
  TEXT_CONTENT_DIGEST
} from '../apps/api/src/first-party-text-package.js';
import { createHarnessTextToolInvoker } from '../apps/api/src/harness-text-invoker.js';
import { registerPluginRuntimeLifecycleRoutes } from '../apps/api/src/plugin-runtime-lifecycle.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const close: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const fn of close.splice(0).reverse()) await fn();
});
suite('native first-party plugin trial (real module bytes, PG gate and Host)', () => {
  async function setup() {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Test PostgreSQL required');
    const schema = `native_trial_${randomBytes(8).toString('hex')}`;
    const pool = createPool({ ...config.database, schema }, () => {});
    close.push(async () => {
      await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
      await pool.end();
    });
    await migrate(pool, 'migrations', schema);
    const root = await mkdtemp(join(tmpdir(), 'keeco-native-trial-'));
    close.push(() => rm(root, { recursive: true, force: true }));
    let bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'trial-owner' });
    close.push(() => bootstrap.close());
    let lifecycle = createInstallationLifecycleSurface({
      pool,
      bootstrap,
      role: 'api',
      packageStoreRoot: root
    });
    const platform = new PluginPlatformService(lifecycle.store);
    close.push(() => platform.close());
    const pkg = await platform.registerPackage({
      ...textPackageRegistration,
      tenantId: 'trial',
      dependencies: []
    });
    const installed = await lifecycle.service.installPackageContent(
      { name: '@keeco/text-tools', version: '1.0.0', trust: 'trusted' },
      archiveFromEntries(textPackageFiles)
    );
    expect(installed.contentDigest).toBe(TEXT_CONTENT_DIGEST);
    await lifecycle.store.sealContentDigest('trial', pkg.id, installed.contentDigest);
    const installation = (
      await platform.install({
        tenantId: 'trial',
        packageId: pkg.id,
        scopeKind: 'tenant',
        idempotencyKey: 'native-install'
      })
    ).installation;
    const request = {
      installationId: installation.id,
      tenantId: 'trial',
      expectedControlVersion: installation.controlVersion,
      idempotencyKey: 'enable'
    };
    let outcome;
    try {
      outcome = await lifecycle.service.enable(request);
    } catch (error) {
      throw new Error(JSON.stringify((error as { fact?: unknown }).fact ?? error), {
        cause: error
      });
    }
    expect(outcome).toMatchObject({ kind: 'applied' });
    const invoke = (
      tenantId = 'trial',
      allow = true,
      input: Record<string, unknown> = { text: '  ＨＥＬＬＯ   world  ' }
    ) =>
      createHarnessTextToolInvoker({
        pool,
        lifecycle,
        bootstrap,
        authorize: async () => allow
      }).invokePluginTool({
        tenantId,
        actorUserId: 'operator',
        installationId: installation.id,
        toolName: 'text.normalize',
        input,
        idempotencyKey: ''
      });
    return {
      pool,
      installation,
      invoke,
      lifecycle: () => lifecycle,
      restart: async () => {
        await bootstrap.close();
        bootstrap = new HarnessBootstrap({ role: 'api', ownerId: 'trial-restarted' });
        lifecycle = createInstallationLifecycleSurface({
          pool,
          bootstrap,
          role: 'api',
          packageStoreRoot: root
        });
        await lifecycle.service.reconcileInstallations({
          assetOf: lifecycle.configurationAssetReader
        });
      },
      version: async () =>
        (await lifecycle.store.findInstallation('trial', installation.id))!.controlVersion
    };
  }
  it('executes real normalization, switches configuration, cold restores and refuses after disable', async () => {
    const s = await setup();
    expect(await s.invoke()).toMatchObject({ result: { text: 'HELLO world' } });
    await expect(
      s.lifecycle().service.configure({
        installationId: s.installation.id,
        tenantId: 'trial',
        expectedControlVersion: await s.version(),
        idempotencyKey: 'upper',
        configurationAsset: '- id: keeco-text-tools\n  config:\n    casing: upper\n'
      })
    ).resolves.toMatchObject({ kind: 'applied' });
    const configured = await s.invoke();
    expect(configured).toMatchObject({ result: { text: 'HELLO WORLD' } });
    await s.restart();
    expect(await s.invoke()).toEqual(configured);
    await expect(
      s.lifecycle().service.disable({
        installationId: s.installation.id,
        tenantId: 'trial',
        expectedControlVersion: await s.version(),
        idempotencyKey: 'disable'
      })
    ).resolves.toMatchObject({ kind: 'applied' });
    await expect(s.invoke()).rejects.toMatchObject({
      status: 409,
      code: 'plugin_runtime_not_active'
    });
  });
  it('rejects foreign tenant, unauthorized caller, injected arguments and content identity mismatch', async () => {
    const s = await setup();
    await expect(s.invoke('other')).rejects.toMatchObject({ status: 404 });
    await expect(s.invoke('trial', false)).rejects.toMatchObject({ status: 403 });
    await expect(s.invoke('trial', true, { text: 'abc', tenantId: 'other' })).rejects.toMatchObject(
      { status: 422 }
    );
    await s.pool.query('UPDATE plugin_packages SET content_digest = $2 WHERE id = $1', [
      s.installation.packageId,
      '0'.repeat(64)
    ]);
    await expect(s.invoke()).rejects.toMatchObject({ status: 404 });
  });
  it('HTTP management retains authorization, control CAS, exact idempotent replay and outcome errors', async () => {
    const s = await setup();
    const app = Fastify();
    close.push(() => app.close());
    let admin = true;
    registerPluginRuntimeLifecycleRoutes(app, {
      service: s.lifecycle().service,
      store: s.lifecycle().store,
      resolveActor: () => ({ tenantId: 'trial', userId: 'operator', admin })
    });
    const path = `/api/v1/plugin-installations/${s.installation.id}/runtime/configure`;
    expect((await app.inject({ method: 'POST', url: path, payload: {} })).statusCode).toBe(400);
    const version = await s.version();
    const payload = {
      expectedControlVersion: version,
      configurationAsset: '- id: keeco-text-tools\n  config:\n    casing: lower\n'
    };
    const first = await app.inject({
      method: 'POST',
      url: path,
      headers: { 'idempotency-key': 'http-lower' },
      payload
    });
    expect(first.statusCode).toBe(200);
    const replay = await app.inject({
      method: 'POST',
      url: path,
      headers: { 'idempotency-key': 'http-lower' },
      payload
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json().data).toEqual(first.json().data);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          headers: { 'idempotency-key': 'stale' },
          payload
        })
      ).statusCode
    ).toBe(409);
    admin = false;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          headers: { 'idempotency-key': 'denied' },
          payload
        })
      ).statusCode
    ).toBe(403);
  });
});
