import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import {
  AsrService,
  MemoryAsrStore,
  type AsrCredentialCipher,
  type AsrEvent,
  type AsrStreamClient
} from '@keeco/asr';
import { SecretsBox } from '@keeco/secrets';
import { buildApp } from '../apps/api/src/app.js';
import {
  ASR_STREAM_PATH,
  ASR_STREAM_PROTOCOL,
  registerAsrRoutes,
  registerAsrStreamRoute,
  type AsrActor
} from '../apps/api/src/asr.js';

/**
 * P15 batch 4 wiring: ASR REST surfaces (tenant settings + self preference)
 * and the streaming WebSocket relay over real sockets with an injected stub
 * upstream client. Store/service semantics live in tests/asr.test.ts; this
 * file proves the HTTP/WS wiring, the legacy wire shapes, error codes, and
 * the downstream frame contract the frontend ASRStreamClient parses.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const cipher: AsrCredentialCipher = (() => {
  const box = new SecretsBox({ masterKey: randomBytes(32).toString('base64') });
  return { seal: (v) => box.encrypt(v), open: (c) => box.decrypt(c) };
})();

const ADMIN: AsrActor = { tenantId: 't-1', userId: 'usr-1', admin: true };
const MEMBER: AsrActor = { tenantId: 't-1', userId: 'usr-1', admin: false };

async function makeRest(
  actor: AsrActor = ADMIN
): Promise<{ app: FastifyInstance; service: AsrService }> {
  const service = new AsrService(new MemoryAsrStore(cipher));
  const app = Fastify({ logger: false });
  registerAsrRoutes(app, { service, resolveActor: () => actor });
  cleanup.push(() => app.close());
  await app.ready();
  return { app, service };
}

describe('asr REST wiring', () => {
  it('GET settings answers the legacy wire shape with masked credentials', async () => {
    const { app, service } = await makeRest();
    const empty = await app.inject({ url: '/api/center/v1/settings/asr' });
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({
      enabled: false,
      provider: '',
      providerConfig: {},
      configured: false
    });
    await service.updateSettings('t-1', {
      enabled: true,
      provider: 'openai_compatible',
      providerConfig: { baseUrl: 'wss://x', apiKey: 'sk-secret-value', model: 'm' }
    });
    const view = await app.inject({ url: '/api/center/v1/settings/asr' });
    expect(view.json()).toEqual({
      enabled: true,
      provider: 'openai_compatible',
      providerConfig: {
        baseUrl: 'wss://x',
        apiKey: { configured: true, last4: 'alue' },
        model: 'm'
      },
      configured: true
    });
  });

  it('settings routes require the admin role (403 for members)', async () => {
    const { app } = await makeRest(MEMBER);
    expect((await app.inject({ url: '/api/center/v1/settings/asr' })).statusCode).toBe(403);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/center/v1/settings/asr/update',
          payload: { enabled: true, provider: 'aliyun_dashscope', providerConfig: { apiKey: 'k' } }
        })
      ).statusCode
    ).toBe(403);
  });

  it('POST settings/update validates and echoes the sanitized view', async () => {
    const { app } = await makeRest();
    const bad = await app.inject({
      method: 'POST',
      url: '/api/center/v1/settings/asr/update',
      payload: { enabled: true, provider: 'bogus', providerConfig: {} }
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({
      code: 'asr_invalid',
      message: '不支持的语音识别供应商。'
    });
    const ok = await app.inject({
      method: 'POST',
      url: '/api/center/v1/settings/asr/update',
      payload: { enabled: true, provider: 'aliyun_dashscope', providerConfig: { apiKey: 'sk-x' } }
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().configured).toBe(true);
    expect(ok.json().providerConfig.apiKey).toEqual({ configured: true, last4: 'sk-x' });
  });

  it('undecodable bodies answer 400 asr_request_invalid', async () => {
    const { app } = await makeRest();
    const response = await app.inject({
      method: 'POST',
      url: '/api/self/v1/asr-preference/update',
      headers: { 'content-type': 'application/json' },
      payload: '{not json'
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toMatchObject({
      code: 'asr_request_invalid',
      message: '请求体不是有效的 JSON 对象。'
    });
  });

  it('preference round-trip: defaults, update, mode-only keeps config', async () => {
    const { app } = await makeRest(MEMBER);
    const initial = await app.inject({ url: '/api/self/v1/asr-preference' });
    expect(initial.json()).toEqual({
      mode: 'browser',
      provider: '',
      providerConfig: {},
      configured: false
    });
    const updated = await app.inject({
      method: 'POST',
      url: '/api/self/v1/asr-preference/update',
      payload: {
        mode: 'stream',
        provider: 'aliyun_dashscope',
        providerConfig: { apiKey: 'sk-personal' }
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().configured).toBe(true);
    expect(updated.json().providerConfig.apiKey).toEqual({ configured: true, last4: 'onal' });
    const modeOnly = await app.inject({
      method: 'POST',
      url: '/api/self/v1/asr-preference/update',
      payload: { mode: 'browser' }
    });
    expect(modeOnly.json().provider).toBe('aliyun_dashscope');
    expect(modeOnly.json().configured).toBe(true);
  });
});

/** Stub upstream client recording sends and emitting queued events. */
class StubStreamClient implements AsrStreamClient {
  readonly audio: Buffer[] = [];
  finished = false;
  closed = false;
  failSend = false;
  private queue: AsrEvent[] = [];
  private waiter: ((r: IteratorResult<AsrEvent>) => void) | null = null;
  private ended = false;

  emit(event: AsrEvent): void {
    if (this.waiter) {
      const waiter = this.waiter;
      this.waiter = null;
      waiter({ value: event, done: false });
      return;
    }
    this.queue.push(event);
  }

  end(): void {
    this.ended = true;
    this.waiter?.({ value: undefined, done: true });
  }

  sendAudio(pcm: Buffer): Promise<void> {
    if (this.failSend) return Promise.reject(new Error('upstream write refused'));
    this.audio.push(pcm);
    return Promise.resolve();
  }

  finish(): Promise<void> {
    this.finished = true;
    return Promise.resolve();
  }

  events(): AsyncIterable<AsrEvent> {
    const next = (): Promise<IteratorResult<AsrEvent>> => {
      const event = this.queue.shift();
      if (event) return Promise.resolve({ value: event, done: false });
      if (this.ended) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => {
        this.waiter = resolve;
      });
    };
    return { [Symbol.asyncIterator]: () => ({ next }) };
  }

  close(): Promise<void> {
    this.closed = true;
    this.end();
    return Promise.resolve();
  }
}

interface WsStack {
  url: string;
  stub: StubStreamClient;
  service: AsrService;
}

async function makeWs(options?: { configure?: boolean }): Promise<WsStack> {
  const service = new AsrService(new MemoryAsrStore(cipher));
  const stub = new StubStreamClient();
  service.setClientFactory(() => Promise.resolve(stub));
  if (options?.configure !== false) {
    await service.updateSettings('t-1', {
      enabled: true,
      provider: 'aliyun_dashscope',
      providerConfig: { apiKey: 'sk-tenant' }
    });
  }
  const app = Fastify({ logger: false });
  await app.register(websocket, {
    options: {
      handleProtocols: (protocols: Set<string>) =>
        protocols.has(ASR_STREAM_PROTOCOL) ? ASR_STREAM_PROTOCOL : false
    }
  });
  registerAsrStreamRoute(app, { service, resolveActor: () => MEMBER });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('expected tcp address');
  cleanup.push(() => app.close());
  return { url: `ws://127.0.0.1:${address.port}${ASR_STREAM_PATH}`, stub, service };
}

/** WebSocket client with a frame queue attached BEFORE open: tests pull in
 * arrival order and never miss the immediate ready frame. */
class TestSocket {
  private readonly frames: Record<string, unknown>[] = [];
  private readonly waiters: ((frame: Record<string, unknown>) => void)[] = [];

  private constructor(readonly socket: WebSocket) {
    socket.on('message', (raw: Buffer) => {
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      } catch {
        return;
      }
      const waiter = this.waiters.shift();
      if (waiter) waiter(frame);
      else this.frames.push(frame);
    });
  }

  static async connect(url: string, protocol: string = ASR_STREAM_PROTOCOL): Promise<TestSocket> {
    const socket = new WebSocket(url, protocol);
    const client = new TestSocket(socket);
    await new Promise<void>((resolvePromise, reject) => {
      socket.once('open', () => resolvePromise());
      socket.once('error', reject);
    });
    return client;
  }

  next(): Promise<Record<string, unknown>> {
    const frame = this.frames.shift();
    if (frame) return Promise.resolve(frame);
    return new Promise((resolvePromise) => {
      this.waiters.push(resolvePromise);
    });
  }

  close(): void {
    this.socket.close();
  }
}

describe('asr stream relay', () => {
  it('refuses connections without the legacy subprotocol', async () => {
    const { url } = await makeWs();
    const socket = new WebSocket(url, 'bogus-protocol');
    const code = await new Promise<number>((resolvePromise) => {
      socket.once('error', () => resolvePromise(-1));
      socket.once('close', (closeCode) => resolvePromise(closeCode));
    });
    expect([-1, 1002, 1006]).toContain(code);
  });

  it('answers not_configured with the legacy message when unconfigured', async () => {
    const { url } = await makeWs({ configure: false });
    const socket = await TestSocket.connect(url);
    expect(await socket.next()).toEqual({ type: 'error', message: '流式语音识别未配置' });
    socket.close();
  });

  it('relays ready, binary audio upstream, stop to finish, and events downstream', async () => {
    const { url, stub } = await makeWs();
    const socket = await TestSocket.connect(url);
    expect(await socket.next()).toEqual({ type: 'ready' });
    // Binary PCM frames flow to the upstream client.
    const pcm = Buffer.alloc(1280, 7);
    socket.socket.send(pcm);
    await vi.waitFor(() => expect(stub.audio).toHaveLength(1));
    expect(stub.audio[0]).toEqual(pcm);
    // Upstream events become downstream frames.
    stub.emit({ kind: 'partial', text: '你' });
    expect(await socket.next()).toEqual({ type: 'partial', text: '你' });
    stub.emit({ kind: 'final', text: '你好' });
    expect(await socket.next()).toEqual({ type: 'final', text: '你好' });
    // Text {"type":"stop"} finishes upstream audio.
    socket.socket.send(JSON.stringify({ type: 'stop' }));
    await vi.waitFor(() => expect(stub.finished).toBe(true));
    // Provider errors are masked with the stable message; the relay closes.
    stub.emit({ kind: 'error', cause: new Error('provider secret detail') });
    expect(await socket.next()).toEqual({ type: 'error', message: '语音识别上游错误。' });
    socket.close();
  });

  it('maps upstream ended to the ended frame and closes', async () => {
    const { url, stub } = await makeWs();
    const socket = await TestSocket.connect(url);
    expect(await socket.next()).toEqual({ type: 'ready' });
    stub.emit({ kind: 'ended' });
    expect(await socket.next()).toEqual({ type: 'ended' });
    socket.close();
  });

  it('reports upstream write failures with the legacy message', async () => {
    const { url, stub } = await makeWs();
    stub.failSend = true;
    const socket = await TestSocket.connect(url);
    expect(await socket.next()).toEqual({ type: 'ready' });
    socket.socket.send(Buffer.alloc(64, 1));
    expect(await socket.next()).toEqual({
      type: 'error',
      message: '语音识别上游写入失败。'
    });
    socket.close();
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describe('asr wiring without database or secrets', () => {
  it('leaves the REST routes unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/center/v1/settings/asr' })).statusCode).toBe(404);
    expect((await built.app.inject({ url: '/api/self/v1/asr-preference' })).statusCode).toBe(404);
  });
});

describePg('asr wiring (PostgreSQL + secrets + session identity)', () => {
  it('serves the self preference behind the session guard', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const runId = randomBytes(4).toString('hex');
    const identityStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: identityStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: `asr-${runId}@example.com`,
      displayName: 'Member',
      password: 'member-password-1'
    });
    // Round 23: mirror the injected subject into the PG directory the
    // authorization plane inside buildApp reads.
    await mirrorDirectorySubjects(fileConfig.database, identityStore, 'local');
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database,
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    // Unauthenticated requests are refused by the session guard.
    expect((await built.app.inject({ url: '/api/self/v1/asr-preference' })).statusCode).toBe(401);
    const login = await identity.login({
      email: `asr-${runId}@example.com`,
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;
    const response = await built.app.inject({
      url: '/api/self/v1/asr-preference',
      headers: { cookie }
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      mode: 'browser',
      provider: '',
      providerConfig: {},
      configured: false
    });
  });
});
