import { describe, expect, it, onTestFinished } from 'vitest';
import { spawn } from 'node:child_process';
import { execPath } from 'node:process';
import { configSchema } from '@keeco/config';
import { mkdtemp, mkdir, rm, copyFile, stat, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  appWeaveEngineServices,
  createAppWeaveEngineSupervisor,
  probeAppWeaveService,
  appWeaveServiceEnv,
  type AppWeaveEngineService
} from '../packages/plugins/src/modules/appweave-mcp/host/engines.js';

// The supervisor owns long-running engine children for the AppWeave MCP
// edition. These tests use a deterministic fixture service (never the real
// engine stack) to pin the ownership contract from the reference host: probe
// free/ours/foreign, spawn with the service env contract, wait for health,
// reuse listeners that are already ours, refuse foreign ones, and confirm
// every child exited on stop.

const fixture = fileURLToPath(new URL('./fixtures/appweave-engines/service.mjs', import.meta.url));

async function reservePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

const localService = (
  id: string,
  port: number,
  args: readonly string[] = []
): AppWeaveEngineService => ({
  id,
  label: id,
  port,
  engine: `${id}-engine`,
  entry: 'service.mjs',
  useTsx: false,
  healthPath: '/health',
  healthMarker: '"template_version"',
  critical: false,
  args
});

async function fixtureRepo(ids: readonly string[]) {
  const root = await mkdtemp(join(tmpdir(), 'keeco-appweave-engines-'));
  for (const id of ids) {
    await mkdir(join(root, `${id}-engine`), { recursive: true });
    await copyFile(fixture, join(root, `${id}-engine`, 'service.mjs'));
  }
  return root;
}

const supervisorOf = (
  repoRoot: string,
  workspaceRoot: string,
  services: readonly AppWeaveEngineService[],
  startTimeoutMs = 15000
) =>
  createAppWeaveEngineSupervisor({
    repoRoot,
    workspaceRoot,
    nodePath: execPath,
    services,
    startTimeoutMs
  });

describe('appweaveMcp configuration section', () => {
  it('parses the operator section with defaults and rejects relative roots', () => {
    const repoRoot = join(tmpdir(), 'projects', 'appweave-mcp');
    const parsed = configSchema.parse({ appweaveMcp: { repoRoot } });
    expect(parsed.appweaveMcp).toMatchObject({
      repoRoot,
      startTimeoutMs: 120000
    });
    expect(parsed.appweaveMcp?.workspaceRoot).toBeUndefined();
    expect(configSchema.safeParse({ appweaveMcp: { repoRoot: 'relative/path' } }).success).toBe(
      false
    );
    expect(configSchema.safeParse({}).data?.appweaveMcp ?? null).toBe(null);
  });
});

describe('AppWeave engine service table', () => {
  it('declares the four reference services on their contract ports', () => {
    const table = appWeaveEngineServices({
      tracer: 14567,
      contextModel: 14569,
      tracerDb: 14570,
      orchestrator: 14571
    });
    expect(table.map((service) => service.id).sort()).toEqual([
      'build-orchestrator',
      'context-model',
      'tracer-db',
      'tracer-webapp'
    ]);
    expect(table.find((service) => service.id === 'build-orchestrator')).toMatchObject({
      port: 14571,
      engine: 'build-orchestrator',
      healthPath: '/health',
      healthMarker: '"module":"build-orchestrator"',
      critical: true
    });
    expect(table.find((service) => service.id === 'tracer-webapp')).toMatchObject({
      port: 14567,
      useTsx: true,
      healthPath: '/api/healthz',
      healthMarker: '"service":"tracer-webapp"'
    });
    expect(table.find((service) => service.id === 'tracer-db')).toMatchObject({
      port: 14570,
      useTsx: false,
      healthMarker: '"module":"tracer-db"'
    });
  });
});

describe('AppWeave engine service env contract', () => {
  it('derives per-service env with the shell winning over dotenv', () => {
    const ports = { tracer: 14567, contextModel: 14569, tracerDb: 14570, orchestrator: 14571 };
    const workspace = join(tmpdir(), 'ws');
    const orchestrator = appWeaveServiceEnv(
      { id: 'build-orchestrator', port: 14571 },
      ports,
      workspace,
      { BUILD_ORCHESTRATOR_PORT: '9999', BUILD_DATABASE_URL: 'postgresql://fixture' }
    );
    expect(orchestrator).toMatchObject({
      BUILD_ORCHESTRATOR_PORT: '14571',
      BUILD_OUTPUT_ROOT: join(workspace, 'outputs'),
      BUILD_LOGS_ROOT: join(workspace, 'logs'),
      BUILD_TRACER_API_URL: 'http://127.0.0.1:14567',
      CONTEXT_MODEL_URL: 'http://127.0.0.1:14569',
      TRACER_DB_URL: 'http://127.0.0.1:14570',
      BUILD_DATABASE_URL: 'postgresql://fixture'
    });
    expect(
      appWeaveServiceEnv({ id: 'tracer-db', port: 14570 }, ports, workspace, {})
    ).toMatchObject({
      DB_SCHEMA_PROBE_PORT: '14570',
      DB_SCHEMA_PROBE_OUTPUT_ROOT: join(workspace, 'outputs', '03-db-schema')
    });
    expect(
      appWeaveServiceEnv({ id: 'tracer-webapp', port: 14567 }, ports, workspace, {})
    ).toMatchObject({
      TRACER_SERVER_PORT: '14567',
      TRACER_SERVER_HOST: '127.0.0.1',
      TRACER_SERVE_STATIC: 'false',
      TRACER_OUTPUT_ROOT: join(workspace, 'outputs', '01-evidence')
    });
    expect(
      appWeaveServiceEnv({ id: 'context-model', port: 14569 }, ports, workspace, {})
    ).toMatchObject({ CONTEXT_MODEL_PORT: '14569' });
  });
});

describe('AppWeave engine port ownership probe', () => {
  it('classifies a free port as free', async () => {
    const port = await reservePort();
    expect(await probeAppWeaveService(localService('probe', port), 500)).toBe('free');
  });

  it('classifies a marker-matching listener as ours', async () => {
    const port = await reservePort();
    const child = spawn(execPath, [fixture, String(port), '/health', '"template_version"'], {
      stdio: 'ignore'
    });
    onTestFinished(async () => {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    });
    await expect
      .poll(async () => probeAppWeaveService(localService('probe', port), 1500), { timeout: 8000 })
      .toBe('ours');
  });

  it('classifies a healthy listener without the marker as foreign', async () => {
    const port = await reservePort();
    const plain: Server = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ service: 'somebody-else' }));
    });
    await new Promise<void>((resolve) => plain.listen(port, '127.0.0.1', resolve));
    onTestFinished(async () => {
      await new Promise<void>((resolve) => plain.close(() => resolve()));
    });
    expect(await probeAppWeaveService(localService('foreign', port), 1000)).toBe('foreign');
  });
});

describe('AppWeave engine supervisor', () => {
  it('starts fixture services, reuses healthy listeners across instances and confirms exit on stop', async () => {
    const root = await fixtureRepo(['alpha']);
    const workspace = join(root, 'workspace');
    const port = await reservePort();
    const service = localService('alpha', port, [String(port), '/health', '"template_version"']);
    const supervisor = supervisorOf(root, workspace, [service]);
    onTestFinished(async () => {
      await supervisor.stop().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    });
    const first = await supervisor.start();
    expect(first).toMatchObject({ started: ['alpha'], reused: [] });
    expect(supervisor.status()).toMatchObject({ alpha: 'healthy' });
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    expect(health.status).toBe(200);
    // The workspace was seeded with the shared roots the services write into.
    for (const dir of [
      join(workspace, 'inputs'),
      join(workspace, 'outputs', '01-evidence'),
      join(workspace, 'outputs', '03-db-schema'),
      join(workspace, 'logs', 'app')
    ])
      expect((await stat(dir)).isDirectory()).toBe(true);
    // A fresh supervisor over the same port reuses the healthy listener.
    const second = supervisorOf(root, workspace, [service]);
    onTestFinished(async () => {
      await second.stop().catch(() => undefined);
    });
    expect(await second.start()).toMatchObject({ started: [], reused: ['alpha'] });
    await second.stop();
    const otherWorkspace = supervisorOf(root, join(root, 'other-workspace'), [service]);
    await expect(otherWorkspace.start()).rejects.toThrow('appweave_engine_workspace_unverified');
    await otherWorkspace.stop();
    // Releasing the reuser must not kill the original owner's child.
    expect(supervisor.status()).toMatchObject({ alpha: 'healthy' });
    await supervisor.stop();
    await expect
      .poll(async () => probeAppWeaveService(service, 500), { timeout: 8000 })
      .toBe('free');
    expect(supervisor.status()).toMatchObject({ alpha: 'stopped' });
  }, 30000);

  it('restarts the owned engine after a successful start followed by a child exit', async () => {
    const root = await fixtureRepo(['restart']);
    const workspace = join(root, 'workspace');
    const port = await reservePort();
    const service = localService('restart', port, [String(port), '/health', '"template_version"']);
    const supervisor = supervisorOf(root, workspace, [service]);
    try {
      await supervisor.start();
      const receipt = join(workspace, 'logs', 'app', 'restart.owner.json');
      const { pid } = JSON.parse(await readFile(receipt, 'utf8'));
      process.kill(pid, 'SIGTERM');
      await expect.poll(() => supervisor.status().restart).toBe('stopped');
      expect(await supervisor.start()).toMatchObject({ started: ['restart'] });
      expect(JSON.parse(await readFile(receipt, 'utf8')).pid).not.toBe(pid);
    } finally {
      await supervisor.stop();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('refuses to start when a foreign listener owns the port', async () => {
    const root = await fixtureRepo(['beta']);
    const port = await reservePort();
    const plain = createServer((request, response) => {
      response.writeHead(200);
      response.end('not-appweave');
    });
    await new Promise<void>((resolve) => plain.listen(port, '127.0.0.1', resolve));
    onTestFinished(async () => {
      await new Promise<void>((resolve) => plain.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    });
    const supervisor = supervisorOf(root, join(root, 'workspace'), [
      localService('beta', port, [String(port), '/health', '"template_version"'])
    ]);
    onTestFinished(async () => {
      await supervisor.stop().catch(() => undefined);
    });
    await expect(supervisor.start()).rejects.toThrow(/beta/u);
    expect(supervisor.status()).toMatchObject({ beta: 'refused' });
  }, 20000);

  it('fails closed and cleans up spawned children when health never arrives', async () => {
    const root = await fixtureRepo(['gamma']);
    const port = await reservePort();
    // Slow-start fixture: the listener only appears after the deadline.
    const service = localService('gamma', port, [
      String(port),
      '/health',
      '"template_version"',
      '8000'
    ]);
    const supervisor = supervisorOf(root, join(root, 'workspace'), [service], 1200);
    onTestFinished(async () => {
      await supervisor.stop().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    });
    await expect(supervisor.start()).rejects.toThrow(/health|timeout/iu);
    await expect
      .poll(async () => probeAppWeaveService(localService('gamma', port), 500), { timeout: 8000 })
      .toBe('free');
  }, 20000);

  it('deduplicates overlapping start() calls into one spawn and makes stop() idempotent', async () => {
    const root = await fixtureRepo(['delta']);
    const port = await reservePort();
    const service = localService('delta', port, [String(port), '/health', '"template_version"']);
    const supervisor = supervisorOf(root, join(root, 'workspace'), [service]);
    onTestFinished(async () => {
      await supervisor.stop().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    });
    const [a, b] = await Promise.all([supervisor.start(), supervisor.start()]);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ started: ['delta'], reused: [] });
    // Exactly one child was spawned: one session header in the engine log.
    const log = await readFile(join(root, 'workspace', 'logs', 'app', 'delta.log'), 'utf8');
    expect(log.split('\n').filter((line) => line.startsWith('=====')).length).toBe(1);
    await supervisor.stop();
    await supervisor.stop();
    expect(supervisor.status()).toMatchObject({ delta: 'stopped' });
  }, 20000);

  it('fails fast when the child exits immediately instead of burning the deadline', async () => {
    const root = await fixtureRepo(['epsilon']);
    const port = await reservePort();
    // No argv: the fixture validates its arguments and exits at once.
    const service = localService('epsilon', port);
    const supervisor = supervisorOf(root, join(root, 'workspace'), [service], 15000);
    onTestFinished(async () => {
      await supervisor.stop().catch(() => undefined);
      await rm(root, { recursive: true, force: true });
    });
    const began = Date.now();
    await expect(supervisor.start()).rejects.toThrow(/health|timeout/iu);
    expect(Date.now() - began).toBeLessThan(8000);
  }, 20000);
});
