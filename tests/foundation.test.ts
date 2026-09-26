import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Context, type Plugin } from 'cordis';
import { configPath, configSchema, loadConfig } from '@keeco/config';
import { monitorPlugin, type MonitorService } from '@keeco/monitor';
import { monitorSnapshotSchema, systemStatusSchema } from '@keeco/contracts';
import { buildApp } from '../apps/api/src/app.js';
import { createPlatformRuntime } from '../apps/api/src/runtime.js';
import { acceptsHtml } from '../apps/api/src/ui.js';

const config = () => configSchema.parse({ logging: { level: 'silent' } });
const observation = {
  layer: 'L4',
  level: 'info',
  component: 'test',
  name: 'scope.test',
  message: 'Test observation'
} as const;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('YAML configuration', () => {
  it('rejects unknown fields and invalid budgets', () => {
    expect(configSchema.safeParse({ secretEnvironment: 'ignored?' }).success).toBe(false);
    expect(configSchema.safeParse({ monitor: { capacity: 0 } }).success).toBe(false);
    expect(() => configPath(['--config'])).toThrow('requires');
  });
  it('does not include operator secrets in validation failures', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-config-'));
    cleanup.push(() => rm(directory, { recursive: true }));
    const filename = join(directory, 'invalid.yaml');
    await writeFile(filename, 'database:\n  connectionString: secret-for-test\n');
    await expect(loadConfig(filename)).rejects.toThrow('database.connectionString');
    await expect(loadConfig(filename)).rejects.not.toThrow('secret-for-test');
  });
  it('rejects frontend configuration in the backend-only project', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-ports-'));
    cleanup.push(() => rm(directory, { recursive: true }));
    const filename = join(directory, 'config.yaml');
    await writeFile(filename, 'web:\n  port: 5190\n');
    await expect(loadConfig(filename)).rejects.toThrow('Invalid configuration');
  });
});

describe('bounded diagnostic monitor', () => {
  let monitor: MonitorService;
  let dispose: () => Promise<void>;
  beforeEach(async () => {
    const context = new Context();
    const fiber = context.plugin(monitorPlugin, { capacity: 2 });
    await fiber;
    monitor = context.monitor;
    dispose = () => fiber.dispose();
    cleanup.push(dispose);
  });
  it('evicts with visible loss counters, preserves identity and isolates snapshots', () => {
    // the plugin activation event already occupies one ring slot
    for (let i = 0; i < 3; i++) monitor.record(observation);
    const snapshot = monitorSnapshotSchema.parse(monitor.snapshot());
    expect(snapshot.evicted).toBe(2);
    expect(snapshot.events.map((event) => event.sequence)).toEqual(['3', '4']);
    snapshot.events[0]!.message = 'mutated';
    expect(monitor.snapshot().events[0]!.message).toBe('Test observation');
  });
  it('isolates observer failures and disposes subscriptions', () => {
    const unsubscribe = monitor.subscribe(() => {
      throw new Error('broken observer');
    });
    expect(() => monitor.record(observation)).not.toThrow();
    expect(monitor.snapshot().listenerErrors).toBe(1);
    unsubscribe();
    unsubscribe();
    expect(monitor.subscriberCount).toBe(0);
  });
  it('bounds subscriber count', () => {
    const off = Array.from({ length: 32 }, () => monitor.subscribe(() => {}));
    expect(() => monitor.subscribe(() => {})).toThrow('limit');
    off.forEach((disposeObserver) => disposeObserver());
    expect(monitor.subscriberCount).toBe(0);
  });
  it('releases observer subscriptions and reports disposal through the plugin effect', async () => {
    monitor.subscribe(() => {});
    expect(monitor.subscriberCount).toBe(1);
    await dispose();
    expect(monitor.subscriberCount).toBe(0);
    expect(monitor.subscriptionsReleased).toBe(true);
    expect(monitor.snapshot().events.at(-1)?.name).toBe('monitor.released');
  });
});

describe('official Cordis integration', () => {
  it('activates and releases the managed effect once on repeated close', async () => {
    const runtime = await createPlatformRuntime(10);
    cleanup.push(() => runtime.close());
    // Profile plugins plus the official Loader and the isolate helper it mounts.
    expect(runtime.context.registry.size).toBe(5);
    expect(runtime.released).toBe(false);
    expect(runtime.agentContext.released).toBe(false);
    await Promise.all([runtime.close(), runtime.close()]);
    expect(runtime.released).toBe(true);
    expect(runtime.agentContext.released).toBe(true);
    expect(runtime.context.registry.size).toBe(0);
    expect(
      runtime.monitor.snapshot().events.filter((event) => event.name === 'scope.released')
    ).toHaveLength(1);
    expect(
      runtime.monitor.snapshot().events.filter((event) => event.name === 'monitor.released')
    ).toHaveLength(1);
  });
  it('cleans up started plugins when activation fails', async () => {
    const context = new Context();
    const failing: Plugin = {
      name: 'keeco-failure-probe',
      apply() {
        throw new Error('intentional activation failure');
      }
    };
    const fiber = context.plugin(failing);
    await expect(fiber).rejects.toThrow('intentional activation failure');
    await fiber.dispose();
    expect(context.registry.size).toBe(0);
  });
  it('leaves no registered plugins when the platform runtime fails to start', async () => {
    // capacity zero fails the plugin schema before the foundation scope mounts
    await expect(createPlatformRuntime(0)).rejects.toThrow();
    const recovery = await createPlatformRuntime(10);
    cleanup.push(() => recovery.close());
    expect(recovery.context.registry.size).toBe(5);
    expect(recovery.released).toBe(false);
  });
});

describe('API and lifecycle', () => {
  it('serves unchanged UI and API on one server without swallowing errors', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'keeco-ui-'));
    cleanup.push(() => rm(directory, { recursive: true }));
    const html = '<!doctype html><html><body>Original frontend fixture</body></html>';
    await writeFile(join(directory, 'index.html'), html);
    await mkdir(join(directory, 'assets'));
    await writeFile(join(directory, 'assets/app.js'), 'export const original = true;');
    await mkdir(join(directory, 'api'));
    await writeFile(join(directory, 'api/unimplemented'), 'must not shadow an API');
    const { app } = await buildApp(config(), { uiDirectory: directory });
    cleanup.push(() => app.close());
    expect((await app.inject('/')).body).toBe(html);
    const navigation = await app.inject({
      url: '/workspace/example',
      headers: { accept: 'text/html' }
    });
    expect(navigation.body).toBe(html);
    expect(navigation.headers['cache-control']).toBe('no-store');
    expect((await app.inject('/assets/app.js')).body).toContain('original = true');
    for (const url of ['/api/unimplemented', '/assets/missing.js', '/platform-config.json']) {
      const response = await app.inject({ url, headers: { accept: 'text/html' } });
      expect(response.statusCode).toBe(404);
      expect(response.json().error.code).toBe('NOT_FOUND');
    }
    expect(
      (await app.inject({ url: '/unknown', headers: { accept: 'text/html;q=0, */*' } })).statusCode
    ).toBe(404);
    expect((await app.inject('/api/v1/system')).json().ui).toBe('bundled');
  });
  it('only falls back for explicit acceptable HTML navigation', () => {
    expect(acceptsHtml('text/html,application/xhtml+xml')).toBe(true);
    expect(acceptsHtml('text/html;q=0, */*')).toBe(false);
    expect(acceptsHtml('application/json')).toBe(false);
  });
  it('returns real status, safe errors and server-owned request identity', async () => {
    const { app } = await buildApp(config());
    cleanup.push(() => app.close());
    const response = await app.inject({
      url: '/api/v1/system',
      headers: { 'x-request-id': 'untrusted-id' }
    });
    const system = systemStatusSchema.parse(response.json());
    expect(system.ready).toBe(true);
    expect(system.database).toBe('disabled');
    expect(system.components.find((c) => c.id === 'harness')?.state).toBe('active');
    expect(response.headers['x-request-id']).not.toBe('untrusted-id');
    expect(response.headers['cache-control']).toBe('no-store');
    const csp = String(response.headers['content-security-policy'] ?? '');
    expect(csp).not.toMatch(/upgrade-insecure-requests/i);
    expect(csp).toMatch(/script-src 'self' 'wasm-unsafe-eval'(?:;|$)/);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(response.headers['strict-transport-security']).toBeUndefined();
    const unknown = await app.inject('/api/v1/missing');
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('NOT_FOUND');
  });
  it('keeps liveness separate from failed database readiness', async () => {
    const settings = config();
    settings.database = {
      connectionString: 'postgresql://unused:unused@127.0.0.1:1/unavailable',
      schema: 'keeco',
      maxConnections: 1
    };
    const { app } = await buildApp(settings);
    cleanup.push(() => app.close());
    expect((await app.inject('/health/live')).statusCode).toBe(200);
    const readiness = await app.inject('/health/ready');
    expect(readiness.statusCode).toBe(503);
    expect(readiness.json()).toEqual({ ready: false, database: 'unavailable' });
  });
  it('closes live SSE subscriptions before shutting down runtime', async () => {
    const { app, monitor, runtime } = await buildApp(config());
    cleanup.push(() => app.close());
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const controller = new AbortController();
    cleanup.push(async () => controller.abort());
    const response = await fetch(`${address}/api/v1/monitor/stream`, { signal: controller.signal });
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain('event: snapshot');
    expect(monitor.subscriberCount).toBe(1);
    await app.close();
    expect(monitor.subscriberCount).toBe(0);
    expect(runtime.released).toBe(true);
    await reader.cancel();
  });
});
