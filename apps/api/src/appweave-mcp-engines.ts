import { appweaveProcessEnvironment } from './appweave-toolchain-path.js';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { get as httpGet } from 'node:http';
import { delimiter, dirname, join } from 'node:path';
import { execPath } from 'node:process';
import { appweaveProcessEnvironment } from './appweave-toolchain-path.js';

/**
 * Engine lifecycle host for the AppWeave MCP edition (织语 MCP 版). The MCP
 * server KeeCo spawns per connection is only a facade; these four long-running
 * engine services are the real backend. The ownership contract mirrors the
 * reference desktop shell (appweave-pack): seed the workspace, classify every
 * port (free / ours / foreign), spawn only what is free with the documented
 * service env (the shell wins over the workspace `.env`), wait for health
 * markers before declaring readiness, reuse listeners that are already ours
 * (host restarts never fight a healthy engine), and confirm every child exited
 * on stop — `taskkill /T /F` on Windows so no grandchild keeps the port.
 */

export const APPWEAVE_ENGINE_HOST = '127.0.0.1';

export interface AppWeaveEnginePorts {
  readonly tracer: number;
  readonly contextModel: number;
  readonly tracerDb: number;
  readonly orchestrator: number;
}

export const defaultAppWeaveEnginePorts: AppWeaveEnginePorts = {
  tracer: 14567,
  contextModel: 14569,
  tracerDb: 14570,
  orchestrator: 14571
};

export interface AppWeaveEngineService {
  readonly id: string;
  readonly label: string;
  readonly port: number;
  /** Directory under the project root that owns the service. */
  readonly engine: string;
  /** Entry script relative to the engine directory. */
  readonly entry: string;
  /** TS entries run with `node --import tsx` (never the tsx CLI — it orphans children). */
  readonly useTsx: boolean;
  readonly localContextModel?: true;
  readonly healthPath: string;
  /** Body fragment proving the listener is really this service. */
  readonly healthMarker: string;
  readonly critical: boolean;
  /** Extra fixed argv for the entry (tests only; real services read env). */
  readonly args?: readonly string[];
}

/** The reference service table; ports and markers mirror the engine sources. */
export function appWeaveEngineServices(ports: AppWeaveEnginePorts): AppWeaveEngineService[] {
  return [
    {
      id: 'context-model',
      label: '语境模型',
      port: ports.contextModel,
      engine: 'context-model',
      entry: 'dist/server/main.js',
      localContextModel: true,
      useTsx: false,
      healthPath: '/health',
      healthMarker: '"template_version"',
      critical: false
    },
    {
      id: 'tracer-db',
      label: '数据库探针',
      port: ports.tracerDb,
      engine: 'tracer-db',
      entry: 'dist/server/main.js',
      useTsx: false,
      healthPath: '/health',
      healthMarker: '"module":"tracer-db"',
      critical: false
    },
    {
      id: 'tracer-webapp',
      label: '网站采集器',
      port: ports.tracer,
      engine: 'tracer-webapp',
      entry: 'apps/server/src/main.ts',
      useTsx: true,
      healthPath: '/api/healthz',
      healthMarker: '"service":"tracer-webapp"',
      critical: false
    },
    {
      id: 'build-orchestrator',
      label: '织语工作台',
      port: ports.orchestrator,
      engine: 'build-orchestrator',
      entry: 'apps/server/main.ts',
      useTsx: true,
      healthPath: '/health',
      healthMarker: '"module":"build-orchestrator"',
      critical: true
    }
  ];
}

/**
 * Per-service environment. The supervisor owns ports and paths, so these
 * values always win over the workspace `.env`; everything else from `.env`
 * (database URLs, timeouts) passes through untouched.
 */
export function appWeaveServiceEnv(
  def: { readonly id: string; readonly port: number },
  ports: AppWeaveEnginePorts,
  workspaceRoot: string,
  dotenv: Readonly<Record<string, string>>
): Record<string, string> {
  const shared: Record<string, string> = { ...dotenv };
  const url = (port: number): string => `http://${APPWEAVE_ENGINE_HOST}:${port}`;
  switch (def.id) {
    case 'build-orchestrator':
      return {
        ...shared,
        BUILD_ORCHESTRATOR_PORT: String(def.port),
        BUILD_OUTPUT_ROOT: join(workspaceRoot, 'outputs'),
        BUILD_LOGS_ROOT: join(workspaceRoot, 'logs'),
        BUILD_TRACER_API_URL: url(ports.tracer),
        CONTEXT_MODEL_URL: url(ports.contextModel),
        TRACER_DB_URL: url(ports.tracerDb)
      };
    case 'context-model':
      return { ...shared, CONTEXT_MODEL_PORT: String(def.port) };
    case 'tracer-db':
      return {
        ...shared,
        DB_SCHEMA_PROBE_PORT: String(def.port),
        DB_SCHEMA_PROBE_OUTPUT_ROOT: join(workspaceRoot, 'outputs', '03-db-schema')
      };
    case 'tracer-webapp':
      return {
        ...shared,
        TRACER_SERVER_PORT: String(def.port),
        TRACER_SERVER_HOST: APPWEAVE_ENGINE_HOST,
        TRACER_SERVE_STATIC: 'false',
        TRACER_OUTPUT_ROOT: join(workspaceRoot, 'outputs', '01-evidence')
      };
    default:
      return shared;
  }
}

export type AppWeavePortOwnership = 'free' | 'ours' | 'foreign';

interface ProbeResult {
  readonly kind: 'http' | 'refused' | 'error';
  readonly status?: number;
  readonly body?: string;
}

function httpProbe(port: number, pathname: string, timeoutMs: number): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const request = httpGet(
      { host: APPWEAVE_ENGINE_HOST, port, path: pathname, timeout: timeoutMs },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          if (body.length < 8192) body += chunk;
        });
        response.on('end', () => resolve({ kind: 'http', status: response.statusCode ?? 0, body }));
        response.on('error', () => resolve({ kind: 'error' }));
      }
    );
    request.on('timeout', () => {
      request.destroy();
      resolve({ kind: 'error' });
    });
    request.on('error', (error: NodeJS.ErrnoException) =>
      resolve({
        kind: error.code === 'ECONNREFUSED' || error.code === 'EHOSTUNREACH' ? 'refused' : 'error'
      })
    );
  });
}

/** free = nobody listens; ours = healthy with the marker; foreign = anything else. */
export async function probeAppWeaveService(
  def: Pick<AppWeaveEngineService, 'port' | 'healthPath' | 'healthMarker'>,
  timeoutMs = 1200
): Promise<AppWeavePortOwnership> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await httpProbe(def.port, def.healthPath, timeoutMs);
    if (result.kind === 'refused') return 'free';
    if (
      result.kind === 'http' &&
      result.status === 200 &&
      (result.body ?? '').includes(def.healthMarker)
    )
      return 'ours';
    if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return 'foreign';
}

/** Same tolerant parsing as the reference shell: KEY=VALUE, # comments, quotes. */
export async function readAppWeaveDotenv(workspaceRoot: string): Promise<Record<string, string>> {
  const text = await readFile(join(workspaceRoot, '.env'), 'utf8').catch(() => '');
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line
      .slice(0, eq)
      .trim()
      .replace(/^export\s+/u, '');
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    )
      value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

export type AppWeaveEngineServiceState = 'starting' | 'healthy' | 'stopped' | 'refused' | 'failed';

export interface AppWeaveEngineStartReport {
  readonly started: readonly string[];
  readonly reused: readonly string[];
}

export interface AppWeaveEngineSupervisorOptions {
  /** Operator-vouched project root containing the four engine directories. */
  readonly repoRoot: string;
  /** User workspace (outputs/, logs/, inputs/, .env); never the repo itself. */
  readonly workspaceRoot: string;
  readonly nodePath?: string;
  readonly services?: readonly AppWeaveEngineService[];
  readonly startTimeoutMs?: number;
  readonly killGraceMs?: number;
  onDiagnostic?(event: { readonly name: string; readonly message?: string }): void;
}

interface TrackedService {
  readonly def: AppWeaveEngineService;
  state: AppWeaveEngineServiceState;
  child: ChildProcess | undefined;
  log: WriteStream | undefined;
  exited: Promise<void> | undefined;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createAppWeaveEngineSupervisor(options: AppWeaveEngineSupervisorOptions) {
  const nodePath = options.nodePath ?? execPath;
  const startTimeoutMs = options.startTimeoutMs ?? 120_000;
  const killGraceMs = options.killGraceMs ?? 5_000;
  const report = (name: string, message?: string): void => {
    try {
      options.onDiagnostic?.({ name, ...(message === undefined ? {} : { message }) });
    } catch {
      // Diagnostics are observations, never authority.
    }
  };
  let startPromise: Promise<AppWeaveEngineStartReport> | undefined;
  const tracked = new Map<string, TrackedService>();
  const states = (): Record<string, AppWeaveEngineServiceState> =>
    Object.fromEntries([...tracked.values()].map((row) => [row.def.id, row.state]));
  const portsOf = (services: readonly AppWeaveEngineService[]): AppWeaveEnginePorts => {
    const find = (id: string): number | undefined =>
      services.find((service) => service.id === id)?.port;
    return {
      tracer: find('tracer-webapp') ?? defaultAppWeaveEnginePorts.tracer,
      contextModel: find('context-model') ?? defaultAppWeaveEnginePorts.contextModel,
      tracerDb: find('tracer-db') ?? defaultAppWeaveEnginePorts.tracerDb,
      orchestrator: find('build-orchestrator') ?? defaultAppWeaveEnginePorts.orchestrator
    };
  };
  const spawnService = (
    def: AppWeaveEngineService,
    ports: AppWeaveEnginePorts,
    dotenv: Readonly<Record<string, string>>
  ): TrackedService => {
    const entry: TrackedService = {
      def,
      state: 'starting',
      child: undefined,
      log: undefined,
      exited: undefined
    };
    const engineRoot = join(options.repoRoot, def.engine);
    // The tracer resolves relative evidence paths three directories above cwd.
    // The orchestrator resolves task material under cwd. Both must share this workspace.
    const cwd =
      def.id === 'tracer-webapp'
        ? join(options.workspaceRoot, '.runtime', 'tracer', 'server')
        : options.workspaceRoot;
    const require = createRequire(join(engineRoot, def.entry));
    const argv = [
      ...(def.useTsx ? ['--import', pathToFileURL(require.resolve('tsx')).href] : []),
      ...(def.localContextModel
        ? [fileURLToPath(new URL('./appweave-context-listener.js', import.meta.url))]
        : []),
      join(engineRoot, def.entry),
      ...(def.localContextModel ? [String(def.port), dotenv['LOG_LEVEL'] ?? 'info'] : []),
      ...(def.args ?? [])
    ];
    const environment: NodeJS.ProcessEnv = {
      ...appweaveProcessEnvironment(),
      ...appWeaveServiceEnv(def, ports, options.workspaceRoot, dotenv),
      PATH: [dirname(nodePath), process.env.PATH ?? ''].filter(Boolean).join(delimiter)
    };
    delete environment.ELECTRON_RUN_AS_NODE;
    const child = spawn(nodePath, argv, {
      cwd,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // A POSIX process group lets stop() reach engine-spawned workers too.
      detached: process.platform !== 'win32'
    });
    entry.child = child;
    entry.exited = new Promise((resolve) => {
      child.once('close', () => resolve());
      child.once('error', () => resolve());
    });
    const log = createWriteStream(join(options.workspaceRoot, 'logs', 'app', `${def.id}.log`), {
      flags: 'a'
    });
    // Stream errors (EACCES, ENOSPC, ENOENT) are asynchronous; an unhandled
    // one would take the host down.
    log.on('error', (error: Error) => report('log_unavailable', `${def.id}: ${error.message}`));
    log.write(`\n===== ${new Date().toISOString()} ${def.label}(${def.id}) :${def.port} =====\n`);
    child.stdout?.on('data', (chunk: Buffer) => log.write(chunk));
    child.stderr?.on('data', (chunk: Buffer) => log.write(chunk));
    entry.log = log;
    child.on('error', (error) => {
      entry.state = 'failed';
      report('spawn_failed', `${def.id}: ${error.message}`);
    });
    child.once('close', () => log.end());
    child.on('exit', (code, signal) => {
      if (entry.state !== 'stopped')
        entry.state = entry.state === 'starting' ? 'failed' : 'stopped';
      report('engine_exited', `${def.id} code=${code} signal=${signal}`);
    });
    tracked.set(def.id, entry);
    return entry;
  };
  const waitHealthy = async (entry: TrackedService, deadline: number): Promise<boolean> => {
    for (;;) {
      const result = await httpProbe(entry.def.port, entry.def.healthPath, 1500);
      // The marker matters: a foreign process binding the port between the
      // probe and the spawn must not pass for our engine.
      if (
        result.kind === 'http' &&
        result.status === 200 &&
        (result.body ?? '').includes(entry.def.healthMarker)
      )
        return true;
      // Fail fast when the child already exited instead of burning the deadline.
      if (entry.state === 'failed') return false;
      if (Date.now() > deadline) return false;
      await delay(400);
    }
  };
  const signalOwned = (entry: TrackedService, signal: NodeJS.Signals): void => {
    const child = entry.child;
    if (!child || child.pid === undefined) return;
    if (process.platform === 'win32') {
      const killed = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore'
      });
      if (killed.status !== 0)
        report('kill_failed', `${entry.def.id}: taskkill status ${String(killed.status)}`);
      return;
    }
    try {
      process.kill(-child.pid, signal);
    } catch {
      child.kill(signal);
    }
  };
  const killOwned = async (entry: TrackedService): Promise<void> => {
    const child = entry.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      entry.state = 'stopped';
      return;
    }
    signalOwned(entry, 'SIGTERM');
    await Promise.race([entry.exited, delay(killGraceMs)]);
    if (child.exitCode === null && child.signalCode === null) signalOwned(entry, 'SIGKILL');
    // Bounded: a child that ignores both signals is reported, never awaited forever.
    await Promise.race([entry.exited, delay(1_000)]);
    entry.state = 'stopped';
  };
  const runStart = async (): Promise<AppWeaveEngineStartReport> => {
    const services = options.services ?? appWeaveEngineServices(defaultAppWeaveEnginePorts);
    for (const def of services)
      if (!tracked.has(def.id))
        tracked.set(def.id, {
          def,
          state: 'stopped',
          child: undefined,
          log: undefined,
          exited: undefined
        });
    const ports = portsOf(services);
    const dotenv = await readAppWeaveDotenv(options.workspaceRoot);
    await mkdir(join(options.workspaceRoot, 'inputs'), { recursive: true });
    await mkdir(join(options.workspaceRoot, 'outputs', '01-evidence'), { recursive: true });
    await mkdir(join(options.workspaceRoot, 'outputs', '03-db-schema'), { recursive: true });
    await mkdir(join(options.workspaceRoot, 'logs', 'app'), { recursive: true });
    await mkdir(join(options.workspaceRoot, '.runtime', 'tracer', 'server'), { recursive: true });
    const started: string[] = [];
    const reused: string[] = [];
    const ownership = await Promise.all(
      services.map(async (def) => ({ def, ownership: await probeAppWeaveService(def) }))
    );
    for (const { def, ownership: own } of ownership) {
      if (own === 'ours') {
        const receipt = await readFile(
          join(options.workspaceRoot, 'logs', 'app', `${def.id}.owner.json`),
          'utf8'
        )
          .then((text) => JSON.parse(text) as { port: number; pid: number })
          .catch(() => null);
        let alive = false;
        if (receipt?.port === def.port) {
          try {
            process.kill(receipt.pid, 0);
            alive = true;
          } catch {
            /* stale owner */
          }
        }
        if (!alive)
          throw new Error(
            `appweave_engine_workspace_unverified: ${def.id} :${def.port}; select unused managed ports`
          );
        tracked.get(def.id)!.state = 'healthy';
        reused.push(def.id);
        continue;
      }
      if (own === 'foreign') {
        tracked.get(def.id)!.state = 'refused';
        report('port_foreign', `${def.id} 127.0.0.1:${def.port}`);
      }
    }
    const refused = ownership.filter((row) => row.ownership === 'foreign');
    if (refused.length > 0) {
      await Promise.all(
        [...tracked.values()].filter((row) => row.state === 'starting').map((row) => killOwned(row))
      );
      throw new Error(
        `appweave_engine_port_foreign: ${refused
          .map((row) => `${row.def.label}(${row.def.id}) 127.0.0.1:${row.def.port}`)
          .join(', ')}`
      );
    }
    const deadline = Date.now() + startTimeoutMs;
    for (const { def, ownership: own } of ownership)
      if (own === 'free') {
        spawnService(def, ports, dotenv);
        started.push(def.id);
      }
    const missing: string[] = [];
    for (const { def, ownership: own } of ownership) {
      if (own !== 'free') continue;
      const entry = tracked.get(def.id)!;
      if (!(await waitHealthy(entry, deadline))) missing.push(def.id);
      else {
        entry.state = 'healthy';
        await writeFile(
          join(options.workspaceRoot, 'logs', 'app', `${def.id}.owner.json`),
          JSON.stringify({ port: def.port, pid: entry.child?.pid })
        );
      }
    }
    if (missing.length > 0) {
      await Promise.all(
        [...tracked.values()].filter((row) => row.child).map((row) => killOwned(row))
      );
      throw new Error(`appweave_engine_health_timeout: ${missing.join(', ')}`);
    }
    return { started, reused };
  };
  return {
    start(): Promise<AppWeaveEngineStartReport> {
      // Overlapping callers share one run; a failed run may be retried.
      startPromise ??= runStart()
        .catch(async (error: unknown) => {
          await Promise.all([...tracked.values()].filter((row) => row.child).map(killOwned));
          throw error;
        })
        .finally(() => {
          startPromise = undefined;
        });
      return startPromise;
    },
    async stop(): Promise<void> {
      // A start() still probing/spawning must settle (or fail) first, so its
      // children are tracked and swept — never orphaned by this stop.
      await startPromise?.catch(() => undefined);
      await Promise.all([...tracked.values()].map((row) => killOwned(row)));
      for (const row of tracked.values()) row.log?.end();
      // A later start() runs the ownership probe again instead of replaying
      // the previous report.
      startPromise = undefined;
    },
    status(): Record<string, AppWeaveEngineServiceState> {
      return states();
    }
  };
}

export type AppWeaveEngineSupervisor = ReturnType<typeof createAppWeaveEngineSupervisor>;
