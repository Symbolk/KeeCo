import { createServer, type Server, type Socket } from 'node:net';
import { randomBytes, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import type { InvocationContext } from '@keeco/agent-protocol';

export interface ApplicationEngineRegistration {
  entry: string;
  sha256: string;
  configuration: Record<string, string>;
  resources?: 'browser' | 'host';
  /** Trusted adapter only: website requests are verified read-only. */
  readOnlyBrowser?: boolean | ((input: ApplicationEngineCall) => boolean);
  timeoutMs?: number;
  capabilities?: string[];
  networkHosts?: string[];
}
export interface ApplicationEngineCall {
  executableId: string;
  installationId: string;
  invocation: InvocationContext;
  toolName: string;
  arguments: Record<string, unknown>;
  signal: AbortSignal;
  assertCurrent(): Promise<void>;
}
interface Engine {
  dispose?(): Promise<void> | void;
  call(input: {
    page?: unknown;
    host?: { call(operation: string, arguments_: unknown): Promise<unknown> };
    toolName: string;
    arguments: Record<string, unknown>;
    invocationId: string;
    runId: string;
    signal: AbortSignal;
    assertCurrent(): Promise<void>;
  }): Promise<unknown>;
}
interface Grant {
  input: ApplicationEngineCall;
  abort: AbortController;
  engine: Engine;
  consumed: boolean;
  registration: ApplicationEngineRegistration;
}

/** A single-call Unix socket bridge. App MCP servers receive no CDP endpoint,
 * cookies, source path or reusable host authority. Host resources are borrowed
 * only after the original Run/App call and session association are rechecked. */
export class ApplicationEngineBridge {
  private readonly grants = new Map<string, Grant>();
  private readonly engines = new Map<string, Promise<Engine>>();
  private readonly sockets = new Set<Socket>();
  private readonly activeCalls = new Set<Promise<unknown>>();
  private endpoint?: Promise<{ directory: string; path: string; server: Server }>;
  private closed = false;
  constructor(
    private readonly options: {
      registrations: ReadonlyMap<string, ApplicationEngineRegistration>;
      evidenceDirectory: string;
      onError?(error: unknown): void;
      withHost?<T>(
        input: ApplicationEngineCall,
        registration: ApplicationEngineRegistration,
        task: (host: {
          call(operation: string, arguments_: unknown): Promise<unknown>;
        }) => Promise<T>
      ): Promise<T>;
      withBrowser<T>(
        input: ApplicationEngineCall,
        task: (page: unknown, assertCurrent: () => Promise<void>) => Promise<T>
      ): Promise<T>;
    }
  ) {}

  private listen() {
    this.endpoint ??= (async () => {
      const directory = await mkdtemp(join(tmpdir(), 'keeco-app-engine-'));
      const path = join(directory, 'host.sock');
      const server = createServer({ allowHalfOpen: true }, (socket) => {
        this.sockets.add(socket);
        socket.once('close', () => this.sockets.delete(socket));
        socket.on('error', () => {});
        socket.setTimeout(35000, () => socket.destroy());
        let body = '',
          handled = false;
        socket.on('data', (chunk) => {
          if (handled) {
            socket.destroy();
            return;
          }
          body += chunk.toString('utf8');
          if (Buffer.byteLength(body) > 1024) {
            socket.destroy();
            return;
          }
          if (!body.includes('\n')) return;
          handled = true;
          const work = this.dispatch(body, socket);
          this.activeCalls.add(work);
          void work.finally(() => this.activeCalls.delete(work)).catch(() => {});
          void work
            .then((value) => {
              const encoded = JSON.stringify({ value });
              if (Buffer.byteLength(encoded) > 4 * 1024 * 1024)
                throw Error('app_engine_result_too_large');
              socket.end(encoded);
            })
            .catch((error: unknown) => {
              this.options.onError?.(error);
              socket.end(
                JSON.stringify({
                  error:
                    'app_engine_call_failed: check source, session, tab origin and current authorization'
                })
              );
            });
        });
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(path, resolve);
      });
      return { directory, path, server };
    })();
    return this.endpoint;
  }

  private async dispatch(body: string, socket: Socket) {
    const request: unknown = JSON.parse(body);
    if (
      !request ||
      typeof request !== 'object' ||
      Object.keys(request).length !== 1 ||
      !('token' in request) ||
      typeof request.token !== 'string'
    )
      throw Error('app_engine_invalid_request');
    const grant = this.grants.get(request.token);
    if (!grant || grant.consumed || this.closed) throw Error('app_engine_invalid_grant');
    grant.consumed = true;
    socket.setTimeout(grant.registration.timeoutMs ?? 35000);
    socket.once('close', () => grant.abort.abort());
    const input = {
      ...grant.input,
      signal: AbortSignal.any([grant.input.signal, grant.abort.signal])
    };
    const check = async () => {
      input.signal.throwIfAborted();
      await input.assertCurrent();
    };
    await check();
    if (grant.registration.resources === 'host') {
      if (!this.options.withHost) throw Error('app_engine_host_unavailable');
      const value = await this.options.withHost(input, grant.registration, (host) =>
        grant.engine.call({
          host,
          toolName: input.toolName,
          arguments: structuredClone(input.arguments),
          invocationId: input.invocation.callId,
          runId: input.invocation.runId,
          signal: input.signal,
          assertCurrent: check
        })
      );
      await check();
      return value;
    }
    const value = await this.options.withBrowser(input, async (page, resourceCheck) => {
      const assertCurrent = async () => {
        await check();
        await resourceCheck();
      };
      await assertCurrent();
      const result = await grant.engine.call({
        page,
        toolName: input.toolName,
        arguments: structuredClone(input.arguments),
        invocationId: input.invocation.callId,
        runId: input.invocation.runId,
        signal: input.signal,
        assertCurrent
      });
      await assertCurrent();
      return result;
    });
    await check();
    return value;
  }

  async open(input: ApplicationEngineCall) {
    try {
      return await this.prepareOpen(input);
    } catch (error) {
      this.options.onError?.(error);
      throw error;
    }
  }
  private async prepareOpen(input: ApplicationEngineCall) {
    const registration = this.options.registrations.get(input.executableId);
    if (!registration) return null;
    if (this.closed) throw Error('app_engine_closed');
    await input.assertCurrent();
    const bytes = await readFile(registration.entry);
    if (createHash('sha256').update(bytes).digest('hex') !== registration.sha256)
      throw Error('app_engine_adapter_changed');
    const key = `${input.installationId}:${input.executableId}:${registration.sha256}`;
    let engine = this.engines.get(key);
    if (!engine) {
      engine = (async () => {
        const module = await import(pathToFileURL(registration.entry).href);
        if (typeof module.createApplicationEngine !== 'function')
          throw Error('app_engine_adapter_invalid');
        const evidenceDirectory = join(this.options.evidenceDirectory, input.installationId);
        await mkdir(evidenceDirectory, { recursive: true, mode: 0o700 });
        const value = await module.createApplicationEngine({
          configuration: structuredClone(registration.configuration),
          evidenceDirectory
        });
        if (!value || typeof value.call !== 'function') throw Error('app_engine_adapter_invalid');
        return value as Engine;
      })();
      this.engines.set(key, engine);
      void engine.catch(() => this.engines.delete(key));
    }
    const instance = await engine;
    if (this.closed) throw Error('app_engine_closed');
    const endpoint = await this.listen();
    await input.assertCurrent();
    if (this.closed) throw Error('app_engine_closed');
    const token = randomBytes(32).toString('hex');
    const abort = new AbortController();
    this.grants.set(token, { input, abort, engine: instance, consumed: false, registration });
    const close = () => {
      this.grants.delete(token);
      abort.abort();
      input.signal.removeEventListener('abort', close);
      clearTimeout(timer);
    };
    const timer = setTimeout(close, registration.timeoutMs ?? 35000);
    timer.unref();
    input.signal.addEventListener('abort', close, { once: true });
    if (input.signal.aborted) close();
    return {
      metadata: {
        'keeco/app-engine': {
          socket: endpoint.path,
          token,
          timeoutMs: registration.timeoutMs ?? 35000
        }
      },
      close
    };
  }

  async close() {
    this.closed = true;
    for (const grant of this.grants.values()) grant.abort.abort();
    this.grants.clear();
    for (const socket of this.sockets) socket.destroy();
    await Promise.allSettled([...this.activeCalls]);
    const engines = [...this.engines.values()];
    this.engines.clear();
    for (const instance of engines) {
      try {
        await (await instance).dispose?.();
      } catch (error) {
        this.options.onError?.(error);
      }
    }
    if (this.endpoint) {
      const endpoint = await this.endpoint;
      await new Promise<void>((resolve) => endpoint.server.close(() => resolve()));
      await rm(endpoint.directory, { recursive: true, force: true });
    }
  }
}
