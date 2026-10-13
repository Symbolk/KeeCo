import { compatPrincipal } from './helpers/compat-principal.js';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import type { Pool } from 'pg';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  createMemorySessionCore,
  SessionService,
  type SessionActorRef,
  type SessionExecutionPort
} from '@keeco/session';
import { createPlatformRuntime, type PlatformRuntime } from '../apps/api/src/runtime.js';
import { CollaborationCompat } from './helpers/retired-api/collaboration-compat.js';
import {
  CHANNEL_PROTOCOL,
  RUNTIME_PROTOCOL,
  registerCollaborationWebSockets
} from './helpers/retired-api/collaboration-ws.js';

/**
 * Legacy collaboration WebSocket compatibility — US11 slice (b): both old
 * endpoints over real sockets against the SESSION-BACKED TRANSLATOR (compat +
 * unified SessionService, no CollaborationService, no outer-run ladder).
 *
 * Test-stack note: the compat layer is pool-bound in production, but this
 * suite pins PROTOCOL behavior (frames, cursors, dedup, receipts, refusals),
 * not data translation — so the pool is a canned double that serves only the
 * agent_runs reads the translated disposition issues, and every legacy-table
 * read resolves empty (nothing is readonly here). Disposition fidelity and
 * the real SQL are pinned by tests/collaboration-compat.pg.test.ts.
 *
 * Frame assertions mirror the legacy client transports' validation rules
 * (actor presence, version-1 envelopes, correlation ids, sequence cursors) —
 * anything the old client would silently drop is a compatibility bug here.
 */

const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };
const OWNER = 'user-1';
const CHANNEL_PATH = '/api/self/v1/collaboration-channel';
const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The agent_runs rows the canned pool serves (snake-free test shape). */
interface CannedRun {
  id: string;
  status: string;
  input: unknown;
  output?: string | null;
  failure?: { code?: string; message?: string } | null;
  sessionId?: string;
}

/**
 * Canned pool double: answers exactly the agent_runs SELECTs the compat
 * translation issues for translated handles; every legacy-table read (and
 * anything else) resolves empty. readCounts lets suites pin projection
 * dedup. If compat's SQL drifts, lookups come back empty and suites fail
 * loudly — re-anchor here is part of the contract.
 */
class CannedPool {
  readonly runs = new Map<string, CannedRun>();
  readonly byIdReads = { count: 0 };

  async query(text: string, _values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const sql = text.replace(/\s+/g, ' ');
    if (!sql.includes('FROM agent_runs')) return { rows: [] };
    const all = [...this.runs.values()];
    if (sql.includes('SELECT output')) {
      const id = String(_values?.[0]);
      const run = this.runs.get(id);
      return { rows: run ? [{ output: run.output ?? null }] : [] };
    }
    if (sql.includes('WHERE id = $1')) {
      this.byIdReads.count += 1;
      const id = String(_values?.[0]);
      const run = this.runs.get(id);
      if (!run || run.sessionId !== String(_values?.[2])) return { rows: [] };
      return {
        rows: [
          {
            id: run.id,
            status: run.status,
            input: run.input,
            failure: run.failure ?? null,
            created_at: new Date(),
            updated_at: new Date()
          }
        ]
      };
    }
    // The by-session list: tenant+session bound rows in created order.
    const sessionId = String(_values?.[1]);
    return {
      rows: all
        .filter((run) => run.sessionId === sessionId)
        .map((run) => ({
          id: run.id,
          status: run.status,
          input: run.input,
          failure: run.failure ?? null,
          created_at: new Date(),
          updated_at: new Date()
        }))
    };
  }
}

/** Scripted execution port: records intents, fakes the ledger run id. */
class ScriptedPort implements SessionExecutionPort {
  readonly submitted: {
    idempotencyKey: string;
    sessionId: string;
    inputId: string;
    prompt: string;
  }[] = [];
  readonly cancelled: string[] = [];
  kicks = 0;

  async preflight() {
    return { ok: true as const };
  }

  async submitRun(input: {
    idempotencyKey: string;
    sessionId: string;
    inputId: string;
    prompt: string;
    actor: SessionActorRef;
    kind: 'advance' | 'steer' | 'queue' | 'context';
  }) {
    this.submitted.push(input);
    return { outcome: 'created' as const, runId: `run-${this.submitted.length}` };
  }

  async cancelRun(_tenantId: string, runId: string) {
    this.cancelled.push(runId);
    return true;
  }
}

interface Stack {
  app: FastifyInstance;
  url: (path: string) => string;
  compat: CollaborationCompat;
  store: InMemorySessionStore;
  sessions: SessionService;
  port: ScriptedPort;
  pool: CannedPool;
  runtime: PlatformRuntime;
  close: () => Promise<void>;
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function makeStack(): Promise<Stack> {
  const runtime = await createPlatformRuntime(64);
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const port = new ScriptedPort();
  const sessions = new SessionService({ store, admission, execution: port });
  const pool = new CannedPool();
  const compat = new CollaborationCompat({
    store,
    pool: pool as unknown as Pool,
    sessions
  });
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (request) => {
    request.raw.sessionPrincipal = compatPrincipal(SCOPE.tenantId, OWNER);
  });
  await app.register(websocket, {
    options: {
      handleProtocols: (protocols: Set<string>) =>
        protocols.has(CHANNEL_PROTOCOL)
          ? CHANNEL_PROTOCOL
          : protocols.has(RUNTIME_PROTOCOL)
            ? RUNTIME_PROTOCOL
            : false
    }
  });
  registerCollaborationWebSockets(app, {
    compat,
    monitor: runtime.monitor,
    // Test-stack kick: the port is synchronous; the counter proves the
    // admitted input kicked the pump without holding the ack.
    kickExecution: () => {
      port.kicks += 1;
    },
    tenantId: SCOPE.tenantId,
    workspaceId: SCOPE.workspaceId
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('expected tcp address');
  const stack: Stack = {
    app,
    url: (path) => `ws://127.0.0.1:${address.port}${path}`,
    compat,
    store,
    sessions,
    port,
    pool,
    runtime,
    close: async () => {
      await app.close();
      await runtime.close();
    }
  };
  cleanup.push(stack.close);
  return stack;
}

/** A translated handle with its session, minted through the compat itself. */
async function makeCollaboration(
  stack: Stack,
  title = 'ws compat suite',
  ownerId: string = OWNER
): Promise<{ handle: string; sessionId: string }> {
  const minted = await stack.compat.mint({
    tenantId: SCOPE.tenantId,
    workspaceId: SCOPE.workspaceId,
    ownerId,
    title
  });
  return { handle: minted.handle, sessionId: minted.sessionId };
}

/** Appends one session event; payload controls runId embedding downstream. */
async function appendEvent(
  stack: Stack,
  sessionId: string,
  input: { eventId: string; type: string; payload?: Record<string, unknown> }
): Promise<void> {
  await stack.store.appendEvents({ tenantId: SCOPE.tenantId }, sessionId, [
    {
      eventId: input.eventId,
      type: input.type,
      source: { kind: 'session', id: sessionId, eventId: input.eventId },
      actor: { type: 'human', id: OWNER },
      payload: input.payload ?? {},
      occurredAt: new Date()
    }
  ]);
}

/** WebSocket client with a frame queue: tests pull in arrival order. */
class TestSocket {
  readonly socket: WebSocket;
  private readonly frames: unknown[] = [];
  private readonly waiters: ((frame: unknown) => void)[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (raw: unknown) => {
      const data = typeof raw === 'string' ? raw : String(raw);
      let frame: unknown;
      try {
        frame = JSON.parse(data);
      } catch {
        frame = undefined;
      }
      const waiter = this.waiters.shift();
      if (waiter) waiter(frame);
      else this.frames.push(frame);
    });
  }

  static async connect(url: string, protocol: string): Promise<TestSocket> {
    const socket = new WebSocket(url, protocol);
    // Listeners must be attached before the handshake completes: the server
    // starts streaming its backlog the instant the connection opens, and
    // frames emitted with no listener attached would be lost.
    const client = new TestSocket(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', (error: Error) => reject(error));
    });
    return client;
  }

  /** A connection the server should refuse to upgrade (wrong subprotocol). */
  static async expectRejection(url: string, protocol: string): Promise<void> {
    const socket = new WebSocket(url, protocol);
    await new Promise<void>((resolve) => {
      socket.once('error', () => resolve());
      socket.once('close', () => resolve());
    });
  }

  send(frame: unknown): void {
    this.socket.send(JSON.stringify(frame));
  }

  private receive(): Promise<unknown> {
    const queued = this.frames.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async next(timeoutMs = 2000): Promise<Record<string, unknown>> {
    const frame = await Promise.race([this.receive(), sleep(timeoutMs).then(() => null)]);
    if (!frame || typeof frame !== 'object') throw new Error('timed out waiting for a frame');
    return frame as Record<string, unknown>;
  }

  /** Collects frames until the predicate holds on the just-received frame. */
  async until(predicate: (frame: Record<string, unknown>) => boolean, timeoutMs = 2000) {
    const deadline = Date.now() + timeoutMs;
    const seen: Record<string, unknown>[] = [];
    for (;;) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(`timed out waiting; saw ${JSON.stringify(seen)}`);
      const frame = await this.next(remaining);
      seen.push(frame);
      if (predicate(frame)) return seen;
    }
  }

  close(): void {
    this.socket.close();
  }
}

function command(id: string, type: string, payload: unknown, extra: Record<string, unknown> = {}) {
  return { version: 1, kind: 'command', type, id, scope: 'collaboration', ...extra, payload };
}

describe('legacy collaboration WebSocket compatibility (session-backed translator)', () => {
  it('serves the collaboration channel with backlog replay and live tail', async () => {
    const stack = await makeStack();
    const { handle, sessionId } = await makeCollaboration(stack);
    await appendEvent(stack, sessionId, {
      eventId: 'e1',
      type: 'input.accepted',
      payload: { excerpt: 'first' }
    });
    const socket = await TestSocket.connect(
      `${stack.url(CHANNEL_PATH)}?collaborationId=${handle}&afterSequence=0`,
      CHANNEL_PROTOCOL
    );
    // The wire numbers from 1 (the frozen legacy line numbering): translated
    // session events renumber +1 onto it, and a legacy cursor of 0 widens to
    // "from the beginning" so the FIRST event is included.
    const backlog = await socket.until((frame) => frame['sequence'] === 1);
    expect(backlog.at(-1)).toMatchObject({
      collaborationId: handle,
      sequence: 1,
      type: 'input.accepted',
      actor: { type: 'human', id: OWNER }
    });
    await appendEvent(stack, sessionId, {
      eventId: 'e2',
      type: 'input.accepted',
      payload: { excerpt: 'second' }
    });
    await socket.until((frame) => frame['sequence'] === 2);
    socket.close();
  });

  it('refuses upgrades and connections with wrong subprotocols', async () => {
    const stack = await makeStack();
    const { handle } = await makeCollaboration(stack);
    await TestSocket.expectRejection(
      `${stack.url(CHANNEL_PATH)}?collaborationId=${handle}`,
      'some.other.protocol'
    );
    await TestSocket.expectRejection(stack.url(RUNTIME_PATH), 'tlaic.not-it.v9');
  });

  it('speaks the runtime channel handshake, subscriptions and run.start admission', async () => {
    const stack = await makeStack();
    const { handle, sessionId } = await makeCollaboration(stack);
    // The scripted port returns deterministic ledger ids (run-1, run-2, …);
    // pre-seeding the pool row lets the ack take the legacy run-SNAPSHOT
    // branch (records.at(-1) over the session's ledger runs).
    stack.pool.runs.set('run-1', {
      id: 'run-1',
      status: 'running',
      input: { prompt: '整理这份需求' },
      sessionId
    });
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    const ready = await socket.next();
    expect(ready).toMatchObject({ kind: 'event', type: 'connection.ready', scope: 'connection' });
    socket.send(
      command('sub-1', 'collaboration.subscribe', { afterSequence: 0 }, { collaborationId: handle })
    );
    const acked = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'sub-1'
    );
    expect(acked.at(-1)).toMatchObject({
      kind: 'ack',
      collaborationId: handle,
      payload: { collaborationId: handle, subscribed: true }
    });
    // run.start on the translated handle = unified admission; the ack primes
    // the client's run snapshot from the ledger row bound to the session.
    socket.send(
      command(
        'run-1',
        'run.start',
        { requestKey: 'rk-1', input: { text: '整理这份需求' } },
        { collaborationId: handle }
      )
    );
    const started = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'run-1'
    );
    expect(started.at(-1)).toMatchObject({
      kind: 'ack',
      collaborationId: handle,
      runId: 'run-1',
      payload: {
        collaborationId: handle,
        runId: 'run-1',
        run: { runId: 'run-1', status: 'running' }
      }
    });
    // Admission kicked the execution pump and reached the unified surface.
    expect(stack.port.kicks).toBeGreaterThan(0);
    expect(stack.port.submitted.at(-1)).toMatchObject({
      prompt: '整理这份需求',
      sessionId
    });
    socket.close();
  });

  it('maps run control commands with acks and rejection envelopes', async () => {
    const stack = await makeStack();
    // The protocol fixture supplies a verified owner principal;
    // minting the session with that owner keeps SessionService.control's
    // effectiveRole check honest instead of special-casing the test.
    const { handle, sessionId } = await makeCollaboration(stack, 'control lane', OWNER);
    stack.pool.runs.set('run-x', {
      id: 'run-x',
      status: 'running',
      input: { prompt: '在跑的任务' },
      sessionId
    });
    // Stop semantics act on the session's LIVE ROOT binding, not the
    // addressed id — bind the run so the cancel reaches the ledger port.
    const bound = await stack.store.bindRun(
      { tenantId: SCOPE.tenantId },
      { sessionId, runId: 'run-x', runRole: 'root' },
      new Date()
    );
    expect(bound.outcome).toBe('bound');
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send(command('cancel-1', 'run.cancel', {}, { collaborationId: handle, runId: 'run-x' }));
    const cancelled = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'cancel-1'
    );
    expect(cancelled.at(-1)).toMatchObject({
      kind: 'ack',
      runId: 'run-x',
      payload: { collaborationId: handle, runId: 'run-x', state: 'running' }
    });
    const view = (cancelled.at(-1)!['payload'] as Record<string, unknown>)['run'] as Record<
      string,
      unknown
    >;
    expect(view).toMatchObject({ runId: 'run-x', status: 'running' });
    expect(stack.port.cancelled).toContain('run-x');
    // Unknown run: the honest rejection envelope, not a fabricated ack.
    socket.send(
      command('cancel-2', 'run.cancel', {}, { collaborationId: handle, runId: 'run-none' })
    );
    const missing = await socket.until(
      (frame) => frame['kind'] === 'error' && frame['correlationId'] === 'cancel-2'
    );
    expect(missing.at(-1)).toMatchObject({
      kind: 'error',
      payload: { code: 'run_not_found' }
    });
    // Malformed envelope: rejected with NO correlation id (there is no valid
    // command to correlate); unknown type keeps the correlated envelope.
    socket.send({ version: 2, kind: 'command', type: 'run.cancel', id: 'bad-1' });
    const malformed = await socket.until(
      (frame) =>
        frame['kind'] === 'error' &&
        (frame['payload'] as Record<string, unknown> | undefined)?.['code'] === 'command_invalid'
    );
    expect(malformed.at(-1)!['correlationId']).toBeUndefined();
    socket.send(command('what-1', 'collaboration.dance', {}, { collaborationId: handle }));
    const unknown = await socket.until(
      (frame) => frame['kind'] === 'error' && frame['correlationId'] === 'what-1'
    );
    expect(unknown.at(-1)).toMatchObject({ payload: { code: 'command_unknown' } });
    socket.close();
  });

  it('restores subscriptions through connection.resume with replay', async () => {
    const stack = await makeStack();
    const { handle, sessionId } = await makeCollaboration(stack);
    await appendEvent(stack, sessionId, { eventId: 'r1', type: 'input.accepted' });
    const first = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await first.next(); // connection.ready
    first.send(
      command('resume-1', 'connection.resume', {
        subscriptions: [{ collaborationId: handle, afterSequence: 0 }]
      })
    );
    // replay.completed rides the chain AFTER the events it terminates — the
    // frame collected on the way to it already includes the replayed event.
    const resumed = await first.until((frame) => frame['type'] === 'replay.completed');
    expect(resumed.some((frame) => frame['sequence'] === 1)).toBe(true);
    first.close();
    await appendEvent(stack, sessionId, { eventId: 'r2', type: 'input.accepted' });
    const second = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await second.next(); // connection.ready
    // The cursor the client echoes back is wire-space (it saw sequence 1), so
    // r2 lands as wire sequence 2 with nothing before it replayed.
    second.send(
      command('resume-2', 'connection.resume', {
        subscriptions: [{ collaborationId: handle, afterSequence: 1 }]
      })
    );
    const replayed = await second.until((frame) => frame['sequence'] === 2);
    expect(replayed.at(-1)).toMatchObject({ collaborationId: handle, sequence: 2 });
    expect(
      replayed
        .filter((frame) => typeof frame['sequence'] === 'number')
        .map((frame) => frame['sequence'])
    ).toEqual([2]);
    second.close();
  });

  it('projects one durable run once across its historical replay events', async () => {
    const stack = await makeStack();
    const { handle, sessionId } = await makeCollaboration(stack);
    stack.pool.runs.set('run-p', {
      id: 'run-p',
      status: 'running',
      input: { prompt: '投影一次' },
      sessionId
    });
    await appendEvent(stack, sessionId, {
      eventId: 'p1',
      type: 'run.started',
      payload: { runId: 'run-p' }
    });
    await appendEvent(stack, sessionId, {
      eventId: 'p2',
      type: 'run.settled',
      payload: { runId: 'run-p' }
    });
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send(
      command('sub-p', 'collaboration.subscribe', { afterSequence: 0 }, { collaborationId: handle })
    );
    await socket.until((frame) => frame['sequence'] === 2);
    // Both replay events carried the run; the projection read the ledger row
    // ONCE for the batch (replay-time view caching per run).
    expect(stack.pool.byIdReads.count).toBe(1);
    socket.close();
  });

  it('answers message.send with the legacy input receipt, replays idempotently', async () => {
    const stack = await makeStack();
    const { handle } = await makeCollaboration(stack);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send(
      command(
        'msg-1',
        'message.send',
        { requestKey: 'rk-m1', input: { text: '你好' } },
        { collaborationId: handle }
      )
    );
    const first = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'msg-1'
    );
    const receipt = first.at(-1)!['payload'] as Record<string, unknown>;
    expect(receipt).toMatchObject({
      accepted: true,
      created: true,
      collaborationId: handle,
      requestedMode: 'queue',
      delivery: 'next_turn',
      status: 'applied'
    });
    expect(receipt['messageId']).toBe(receipt['inputId']);
    expect(receipt['sourceRunId']).toBe(receipt['inputId']);
    // Same requestKey: the unified admission token replays — created flips
    // false and the SAME input id comes back (no second submission).
    socket.send(
      command(
        'msg-2',
        'message.send',
        { requestKey: 'rk-m1', input: { text: '你好' } },
        { collaborationId: handle }
      )
    );
    const replay = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'msg-2'
    );
    expect(replay.at(-1)!['payload']).toMatchObject({
      created: false,
      inputId: receipt['inputId']
    });
    expect(stack.port.submitted).toHaveLength(1);
    socket.close();
  });

  it('keeps per-collaboration cursors unmixed on one shared connection', async () => {
    const stack = await makeStack();
    const a = await makeCollaboration(stack, 'A');
    const b = await makeCollaboration(stack, 'B');
    await appendEvent(stack, a.sessionId, { eventId: 'a1', type: 'input.accepted' });
    await appendEvent(stack, b.sessionId, { eventId: 'b1', type: 'input.accepted' });
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send(
      command(
        'sub-a',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId: a.handle }
      )
    );
    socket.send(
      command(
        'sub-b',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId: b.handle }
      )
    );
    await socket.until((frame) => frame['sequence'] === 1 && frame['collaborationId'] === a.handle);
    await socket.until((frame) => frame['sequence'] === 1 && frame['collaborationId'] === b.handle);
    await appendEvent(stack, a.sessionId, { eventId: 'a2', type: 'input.accepted' });
    const next = await socket.until((frame) => frame['sequence'] === 2);
    expect(next.at(-1)!['collaborationId']).toBe(a.handle);
    socket.close();
  });

  it('dedupes an unscoped first turn resent after reconnect by request key', async () => {
    const stack = await makeStack();
    const first = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await first.next(); // connection.ready
    first.send(
      command('open-1', 'message.send', { requestKey: 'rk-open', input: { text: '开场' } })
    );
    const opened = await first.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'open-1'
    );
    const handle = (opened.at(-1)!['payload'] as Record<string, unknown>)[
      'collaborationId'
    ] as string;
    expect(handle).toMatch(/^colb_[0-9a-f]{24}$/);
    first.close();
    // The reconnect replays the SAME first turn: the deterministic implicit
    // alias converges on the ONE session — same handle, created=false.
    const second = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await second.next(); // connection.ready
    second.send(
      command('open-2', 'message.send', { requestKey: 'rk-open', input: { text: '开场' } })
    );
    const replay = await second.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'open-2'
    );
    expect(replay.at(-1)!['payload']).toMatchObject({
      collaborationId: handle,
      created: false
    });
    second.close();
  });

  it('refuses retired outer-face negotiation honestly instead of acking a lie', async () => {
    const stack = await makeStack();
    const { handle } = await makeCollaboration(stack);
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    const expectCode = async (
      id: string,
      type: string,
      payload: unknown,
      code: string,
      extra: Record<string, unknown> = {}
    ): Promise<void> => {
      socket.send(command(id, type, payload, extra));
      const rejected = await socket.until(
        (frame) => frame['kind'] === 'error' && frame['correlationId'] === id
      );
      expect(rejected.at(-1)!['payload']).toMatchObject({ code });
    };
    // Plugin selection and Document grants retire with the aggregate: acking
    // a submission that silently dropped the client's selection is a lie.
    await expectCode(
      'plug-1',
      'run.start',
      { plugins: ['keeco-office'], input: { text: 'hi' } },
      'plugin_selection_retired',
      { collaborationId: handle }
    );
    await expectCode(
      'grant-1',
      'run.start',
      { input: { text: 'hi', grants: [{ documentId: 'doc-1' }] } },
      'office_grant_retired',
      { collaborationId: handle }
    );
    // Steering needed the retired waiting ladder; queue promotes through
    // admission instead.
    await expectCode(
      'steer-1',
      'input.append',
      { mode: 'steer', input: { text: '改一下' } },
      'steer_retired',
      { collaborationId: handle }
    );
    socket.send(
      command(
        'queue-1',
        'input.append',
        { mode: 'queue', clientMessageId: 'cm-1', input: { text: '排队补一句' } },
        { collaborationId: handle }
      )
    );
    const queued = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'queue-1'
    );
    expect(queued.at(-1)!['payload']).toMatchObject({
      accepted: true,
      collaborationId: handle,
      requestedMode: 'queue',
      status: 'applied',
      clientMessageId: 'cm-1'
    });
    socket.close();
  });
});
