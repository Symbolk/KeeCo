import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { stringify } from 'yaml';
import {
  configSchema,
  loadConfig,
  platformPluginConfiguration,
  PlatformPluginConfiguration
} from '@keeco/config';
import { registerPluginOnlineConfiguration } from '../apps/api/src/plugin-online-configuration.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
  vi.unstubAllEnvs();
});
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-plugin-config-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'runtime.yaml');
  const base = {
    secrets: { masterKey: randomBytes(32).toString('base64') },
    database: { connectionString: 'postgresql://initial:private@localhost/isolated' }
  };
  await writeFile(file, stringify(base), { mode: 0o600 });
  const config = await loadConfig(file);
  const store = platformPluginConfiguration(config)!;
  return { file, config, store };
}
describe('encrypted online Cordis platform configuration', () => {
  it('requires a real key and an explicit persistent path for production saves', async () => {
    const { store, file } = await setup();
    // Production mode is declared in YAML configuration (environment field),
    // not NODE_ENV — services never read the process environment.
    const strict = new PlatformPluginConfiguration(store.filename, {
      ...store.base,
      environment: 'production'
    });
    expect((await strict.view('monitor')).writable).toBe(false);
    await expect(strict.change('monitor', { capacity: 50 }, 1)).rejects.toThrow('持久化');
    const production = new PlatformPluginConfiguration(store.filename, {
      ...store.base,
      environment: 'production',
      pluginConfigurationFile: store.filename
    });
    expect((await production.view('monitor')).writable).toBe(true);
    const weak = new PlatformPluginConfiguration(
      `${file}.weak`,
      configSchema.parse({
        secrets: { allowDevFallback: true },
        pluginConfigurationFile: `${file}.weak`
      })
    );
    expect((await weak.view('monitor')).writable).toBe(false);
    await expect(weak.change('monitor', { capacity: 50 }, 1)).rejects.toThrow('主密钥');
  });
  it('persists secrets without disclosure and loads desired configuration only at next startup', async () => {
    const { store, file, config } = await setup();
    const connectionString = 'postgresql://new:only-encrypted@localhost/next';
    const result = await store.change('foundation', { connectionString, maxConnections: 7 }, 1);
    expect(result.applyOutcome).toBe('restart-required');
    expect(JSON.stringify(result)).not.toContain('only-encrypted');
    expect(result.secretFieldsSet).toContain('connectionString');
    expect(config.database?.maxConnections).toBe(5);
    expect(await readFile(`${file}.plugins.enc`, 'utf8')).not.toContain('postgresql');
    const restarted = await loadConfig(file);
    expect(restarted.database?.connectionString).toBe(connectionString);
    expect(restarted.database?.maxConnections).toBe(7);
    expect((await platformPluginConfiguration(restarted)!.view('foundation')).applyOutcome).toBe(
      'applied'
    );
    await store.change('foundation', { connectionString: null, maxConnections: null }, 2);
    expect((await loadConfig(file)).database?.maxConnections).toBe(5);
    expect((await store.view('foundation')).applyOutcome).toBe('applied');
  });
  it('rejects stale writers, field injection and cross-field invalid values without modifying the stored version', async () => {
    const { store, file } = await setup();
    await store.change('agent-loop', { maxConcurrentAttempts: 8 }, 1, true);
    expect((await store.view('agent-loop')).controlVersion).toBe(1);
    await store.change('agent-loop', { maxConcurrentAttempts: 8 }, 1);
    await expect(store.change('agent-loop', { maxConcurrentAttempts: 9 }, 1)).rejects.toThrow(
      '刷新'
    );
    await expect(store.change('agent-loop', { maxConcurrentAttempts: 0 }, 2)).rejects.toThrow();
    await expect(store.change('agent-loop', { secrets: 'inject' }, 2)).rejects.toThrow('未声明');
    await expect(
      store.change('agent-context', { maxCharacters: 256, summaryCharacters: 1024 }, 2)
    ).rejects.toThrow();
    await expect(
      store.change('agent-loop', { leaseRenewIntervalMs: 2000, leaseTtlMs: 1000 }, 2)
    ).rejects.toThrow('小于');
    expect((await loadConfig(file)).runtime.maxConcurrentAttempts).toBe(8);
    expect((await store.view('agent-loop')).controlVersion).toBe(2);
  });
  it('keeps profile configuration and form values consistent, preserves other rows and rejects a wrong decryption key', async () => {
    const { store, file } = await setup();
    const raw = configSchema.parse({
      secrets: { masterKey: randomBytes(32).toString('base64') },
      composition: {
        api: [
          { id: 'keeco-monitor', config: { capacity: 40 } },
          { id: 'keeco-conversion', config: { sweepBatch: 9 } }
        ]
      }
    });
    const profile = new PlatformPluginConfiguration(`${file}.profile.enc`, raw);
    await profile.load();
    expect((await profile.view('monitor')).values.capacity).toBe(40);
    await profile.change('monitor', { capacity: 80 }, 1);
    const next = await profile.load();
    expect(next.monitor.capacity).toBe(80);
    expect(next.composition.api.find((row) => row.id === 'keeco-monitor')?.config).toEqual({
      capacity: 80
    });
    expect(next.composition.api.find((row) => row.id === 'keeco-conversion')?.config).toEqual({
      sweepBatch: 9
    });
    await profile.change('conversion', { sweepIntervalMs: 3000 }, 2);
    expect(
      (await profile.load()).composition.api.find((row) => row.id === 'keeco-conversion')?.config
    ).toMatchObject({ sweepIntervalMs: 3000, sweepBatch: 9 });
    await store.change('monitor', { capacity: 50 }, 1);
    await expect(
      new PlatformPluginConfiguration(`${file}.plugins.enc`, raw).load()
    ).rejects.toThrow();
  });
  it('denies platform configuration to enterprise-only administrators and rejects cross-enterprise hints', async () => {
    const { config } = await setup();
    const app = Fastify();
    cleanup.push(() => app.close());
    registerPluginOnlineConfiguration(app, {
      config,
      credentials: null,
      writableCredentials: null,
      resolveActor: (request) =>
        request.headers.authorization ? { tenantId: 'enterprise-a', userId: 'user-a' } : null,
      authorize: async (_actor, permission) => permission === 'plugin.manage'
    });
    const url = '/api/v1/plugin-market/online-configuration/foundation';
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: { authorization: 'test' } })).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          url: `${url}?tenantId=enterprise-b`,
          headers: { authorization: 'test' }
        })
      ).statusCode
    ).toBe(403);
  });
  it('uses the same schema and versioned save endpoint for platform administrators', async () => {
    const { config } = await setup();
    const app = Fastify();
    cleanup.push(() => app.close());
    registerPluginOnlineConfiguration(app, {
      config,
      credentials: null,
      writableCredentials: null,
      resolveActor: () => ({ tenantId: 'enterprise-a', userId: 'user-a' }),
      authorize: async () => true
    });
    const url = '/api/v1/plugin-market/online-configuration/monitor';
    expect((await app.inject({ url })).json().schema.properties.capacity.title).toBe(
      '平台事件保留数量'
    );
    const response = await app.inject({
      method: 'POST',
      url,
      payload: { values: { capacity: 800 }, expectedControlVersion: 1 }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      values: { capacity: 800 },
      effectiveValues: { capacity: 300 },
      controlVersion: 2,
      applyOutcome: 'restart-required'
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url,
          payload: { values: { capacity: 900 }, expectedControlVersion: 1 }
        })
      ).statusCode
    ).toBe(409);
  });
});
