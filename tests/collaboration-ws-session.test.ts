import { accountAuthority } from './helpers/account-world.js';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import type { Pool } from 'pg';
import { IdentityService, InMemoryIdentityStore } from '@keeco/identity';
import type { MonitorService } from '@keeco/monitor';
import { configSchema } from '@keeco/config';
import {
  InMemorySessionAdmission,
  InMemorySessionStore,
  createMemorySessionCore,
  SessionService,
  type SessionActorRef,
  type SessionExecutionPort,
  type SessionTenantScope
} from '@keeco/session';
import { buildApp } from '../apps/api/src/app.js';
import { createSessionGuard } from '../apps/api/src/session-auth.js';
import { createPlatformRuntime, type PlatformRuntime } from '../apps/api/src/runtime.js';
import { CollaborationCompat } from './helpers/retired-api/collaboration-compat.js';
import {
  CHANNEL_PROTOCOL,
  RUNTIME_PROTOCOL,
  registerCollaborationWebSockets
} from './helpers/retired-api/collaboration-ws.js';

/**
 * P01/P06 — connection-lifetime session revocation for the two legacy
 * collaboration WebSockets, over the US11 slice-(b) SESSION-BACKED
 * TRANSLATOR (compat + unified SessionService; no CollaborationService, no
 * outer-run ladder). Every test drives real loopback sockets against a real
 * IdentityService over the in-memory identity store (no database, no PG):
 *
 * - logout / change-password / TTL expiry / account suspension close idle
 *   sockets (1008) within the revalidation window;
 * - a command is only admitted by a session check that started after the
 *   command arrived — a stale in-flight success can never vouch for it;
 * - a hung or failing check closes 1011 (fail closed) with a fixed,
 *   non-sensitive monitor message;
 * - closed connections leave no poll tail behind, including when the socket
 *   dies while connection setup is still awaiting;
 * - trusted-local (no identity) keeps the legacy ungated semantics.
 *
 * The retired composer-agent negotiation cases that used to live here are
 * superseded: agent selection retires with the aggregate (the refusal matrix
 * lives in tests/collaboration-ws.test.ts); what identity changes here is
 * only WHO the actor is, pinned by the admission cases below. "No run was
 * created" assertions read the scripted execution port instead of the
 * retired outer-run tables.
 */

const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };
const CHANNEL_PATH = '/api/self/v1/collaboration-channel';
const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';
const COOKIE_NAME = 'keeco_session';
const PASSWORD = 'correct-horse-battery';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolveValue, rejectValue) => {
    resolve = resolveValue;
    reject = rejectValue;
  });
  return { promise, resolve, reject };
}

interface CapturedRecord {
  name: string;
  message: string;
}

/** The agent_runs rows the canned pool serves (snake-free test shape). */
interface CannedRun {
  id: string;
  status: string;
  input: unknown;
  output?: string | null;
  sessionId?: string;
}

/**
 * Canned pool double: serves only the agent_runs SELECTs the translated
 * compat disposition issues; everything else resolves empty. Real SQL
 * translation is pinned by tests/collaboration-compat.pg.test.ts.
 */
class CannedPool {
  readonly runs = new Map<string, CannedRun>();

  async query(text: string, _values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const sql = text.replace(/\s+/g, ' ');
    if (!sql.includes('FROM agent_runs')) return { rows: [] };
    const all = [...this.runs.values()];
    if (sql.includes('SELECT output')) {
      const run = this.runs.get(String(_values?.[0]));
      return { rows: run ? [{ output: run.output ?? null }] : [] };
    }
    if (sql.includes('WHERE id = $1')) {
      const run = this.runs.get(String(_values?.[0]));
      if (!run || run.sessionId !== String(_values?.[2])) return { rows: [] };
      return {
        rows: [
          {
            id: run.id,
            status: run.status,
            input: run.input,
            failure: null,
            created_at: new Date(),
            updated_at: new Date()
          }
        ]
      };
    }
    const sessionId = String(_values?.[1]);
    return {
      rows: all
        .filter((run) => run.sessionId === sessionId)
        .map((run) => ({
          id: run.id,
          status: run.status,
          input: run.input,
          failure: null,
          created_at: new Date(),
          updated_at: new Date()
        }))
    };
  }
}

/** Scripted execution port: records admitted submissions, fakes run ids. */
class ScriptedPort implements SessionExecutionPort {
  readonly submitted: { idempotencyKey: string; prompt: string }[] = [];

  async preflight() {
    return { ok: true as const };
  }

  async submitRun(input: {
    idempotencyKey: string;
    prompt: string;
    actor: SessionActorRef;
    kind: 'advance' | 'steer' | 'queue' | 'context';
  }) {
    this.submitted.push({ idempotencyKey: input.idempotencyKey, prompt: input.prompt });
    return { outcome: 'created' as const, runId: `run-${this.submitted.length}` };
  }

  async cancelRun() {
    return true;
  }
}

/**
 * Store double with injectable per-call delays (race control) and event-read
 * timestamps — the poll tail the translator attaches is observable through
 * listEvents, so a leaked poll keeps ticking past a dead socket.
 */
class InstrumentedSessionStore extends InMemorySessionStore {
  delays: { resolveAlias?: number; listEvents?: number } = {};
  private readonly listEventsAt: { sessionId: string; at: number }[] = [];

  override async resolveAlias(
    tenantId: string,
    sourceKind: Parameters<InMemorySessionStore['resolveAlias']>[1],
    sourceId: string
  ) {
    if (this.delays.resolveAlias) await sleep(this.delays.resolveAlias);
    return super.resolveAlias(tenantId, sourceKind, sourceId);
  }

  override async listEvents(
    scope: SessionTenantScope,
    sessionId: string,
    options: { afterSeq?: number; limit?: number }
  ) {
    if (this.delays.listEvents) await sleep(this.delays.listEvents);
    const page = await super.listEvents(scope, sessionId, options);
    this.listEventsAt.push({ sessionId, at: Date.now() });
    return page;
  }

  readsOf(sessionId: string): number {
    return this.listEventsAt.filter((entry) => entry.sessionId === sessionId).length;
  }

  lastReadAt(sessionId: string): number | null {
    const entries = this.listEventsAt.filter((entry) => entry.sessionId === sessionId);
    return entries.length ? entries.at(-1)!.at : null;
  }
}

interface StackOptions {
  /** Session revalidation windows; small values keep tests fast. */
  intervalMs?: number;
  timeoutMs?: number;
  /** Validate override (hang/throw/latency); defaults to identity.resolveSession. */
  validate?: (token: string) => Promise<boolean>;
  /** Simulates a miswired arbiter: principal verified but token not stashed. */
  omitToken?: boolean;
  /** Session TTL for the stack's identity service (expiry tests). */
  sessionTtlMs?: number;
  /** Emits the trusted-local profile: no guard, no revalidation hook. */
  trustedLocal?: boolean;
  /** Captured monitor records (asserted for fixed, non-sensitive messages). */
  records?: CapturedRecord[];
  onServerMessage?: () => void;
  failMonitor?: boolean;
}

interface Stack {
  identity: Awaited<ReturnType<typeof accountAuthority>>['accounts'];
  resolveSession: Awaited<ReturnType<typeof accountAuthority>>['guard']['resolve'];
  identityStore: Awaited<ReturnType<typeof accountAuthority>>['store'];
  suspendAccount: () => Promise<void>;
  expireSession: () => Promise<void>;
  userId: string;
  sessionToken: string;
  sessionId: string;
  compat: CollaborationCompat;
  store: InstrumentedSessionStore;
  port: ScriptedPort;
  pool: CannedPool;
  url: (path: string) => string;
  cookieFor: (token: string) => string;
  mint: (input: { title: string; ownerId?: string; workspaceId?: string }) => Promise<{
    handle: string;
    sessionId: string;
  }>;
  appendEvent: (
    sessionId: string,
    input: { eventId: string; type: string; payload?: Record<string, unknown>; actorId?: string }
  ) => Promise<void>;
  close: () => Promise<void>;
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function makeStack(options: StackOptions = {}): Promise<Stack> {
  const runtime: PlatformRuntime = await createPlatformRuntime(64);
  const records = options.records ?? [];
  const monitored = new Proxy(runtime.monitor, {
    get(target, property, receiver) {
      if (property === 'record')
        return (observation: CapturedRecord & Record<string, unknown>) => {
          if (options.failMonitor && observation.name.startsWith('collaboration.ws_session.'))
            throw new Error('diagnostics unavailable');
          records.push({ name: observation.name, message: observation.message });
          return target.record(observation as never);
        };
      return Reflect.get(target, property, receiver);
    }
  }) as unknown as MonitorService;

  const core = createMemorySessionCore();
  const store = new InstrumentedSessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const port = new ScriptedPort();
  const sessions = new SessionService({ store, admission, execution: port });
  const pool = new CannedPool();
  const compat = new CollaborationCompat({ store, pool: pool as unknown as Pool, sessions });

  const {
    identity,
    accounts,
    store: identityStore,
    participation,
    pool: accountPool
  } = await accountAuthority(cleanup, SCOPE.tenantId, options.sessionTtlMs);
  const user = await identity.createUser({
    email: 'ws-session@example.com',
    displayName: 'WS Session User',
    password: PASSWORD
  });
  const login = await accounts.login({
    email: 'ws-session@example.com',
    password: PASSWORD,
    ip: '127.0.0.1',
    userAgent: 'vitest'
  });
  if (!login) throw new Error('test login failed');
  const sessionToken = login.token;

  const guard = options.trustedLocal
    ? null
    : createSessionGuard({ identity, accounts, participation, cookieName: COOKIE_NAME });

  const app: FastifyInstance = Fastify({ logger: false });
  // Production pattern: the ws plugin routes off a private dispatch server;
  // the real server's upgrade event is arbitrated (mirroring app.ts).
  const wsDispatch = createServer();
  await app.register(websocket, {
    options: {
      server: wsDispatch,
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
    tenantId: SCOPE.tenantId,
    workspaceId: SCOPE.workspaceId,
    monitor: monitored,
    kickExecution: () => {
      // The scripted port settles synchronously; admission proofs read it.
    },
    ...(options.trustedLocal
      ? {}
      : {
          sessionRevalidation: {
            validate:
              options.validate ??
              ((token: string) => guard!.resolve(token).then((live) => live !== null)),
            ...(options.intervalMs !== undefined ? { intervalMs: options.intervalMs } : {}),
            ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {})
          }
        })
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  app.websocketServer.on('connection', (socket) => {
    socket.on('message', () => options.onServerMessage?.());
  });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('expected tcp address');
  const port2 = address.port;

  // Upgrade arbiter, mirroring app.ts: verify session + same-origin, stash the
  // principal and the raw token, then hand the socket to the dispatch server.
  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    if (!guard) {
      wsDispatch.emit('upgrade', request, socket, head);
      return;
    }
    void guard
      .verifyUpgrade(request)
      .then((result) => {
        if (socket.destroyed) return;
        if ('principal' in result) {
          request.sessionPrincipal = result.principal;
          if (!options.omitToken) request.sessionToken = result.sessionToken;
          wsDispatch.emit('upgrade', request, socket, head);
          return;
        }
        const statusText = result.status === 403 ? 'Forbidden' : 'Unauthorized';
        socket.write(`HTTP/1.1 ${result.status} ${statusText}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
      })
      .catch(() => {
        if (!socket.destroyed) socket.destroy();
      });
  };
  app.server.on('upgrade', onUpgrade);

  const stack: Stack = {
    identity: accounts,
    resolveSession: createSessionGuard({
      identity,
      accounts,
      participation,
      cookieName: COOKIE_NAME
    }).resolve,
    identityStore,
    expireSession: async () => {
      await accountPool.query(
        "UPDATE identity_account_sessions SET expires_at=now() - interval '1 second' WHERE id=$1",
        [login.principal.session.id]
      );
    },
    suspendAccount: async () => {
      await accountPool.query("UPDATE identity_accounts SET status='disabled' WHERE id=$1", [
        login.principal.authentication.accountId
      ]);
    },
    userId: user.id,
    sessionToken,
    sessionId: login.principal.session.id,
    compat,
    store,
    port,
    pool,
    url: (path) => `ws://127.0.0.1:${port2}${path}`,
    cookieFor: (token) => `${COOKIE_NAME}=${token}`,
    mint: async (input) => {
      const minted = await compat.mint({
        tenantId: SCOPE.tenantId,
        workspaceId: input.workspaceId ?? SCOPE.workspaceId,
        ownerId: input.ownerId ?? user.id,
        title: input.title
      });
      return { handle: minted.handle, sessionId: minted.sessionId };
    },
    appendEvent: async (sessionId, input) => {
      await store.appendEvents({ tenantId: SCOPE.tenantId }, sessionId, [
        {
          eventId: input.eventId,
          type: input.type,
          source: { kind: 'session', id: sessionId, eventId: input.eventId },
          actor: { type: 'human', id: input.actorId ?? user.id },
          payload: input.payload ?? {},
          occurredAt: new Date()
        }
      ]);
    },
    close: async () => {
      app.server.off('upgrade', onUpgrade);
      await app.close();
      wsDispatch.close();
      await runtime.close();
    }
  };
  cleanup.push(stack.close);
  return stack;
}

interface TestSocket {
  send: (frame: unknown) => void;
  next: (timeoutMs?: number) => Promise<Record<string, unknown>>;
  until: (
    predicate: (frame: Record<string, unknown>) => boolean,
    timeoutMs?: number
  ) => Promise<Record<string, unknown>[]>;
  closed: Promise<{ code: number; reason: string }>;
  close: () => void;
}

function connect(url: string, protocol: string, cookie?: string): TestSocket {
  const socket = new WebSocket(url, protocol, {
    ...(cookie ? { headers: { cookie } } : {})
  });
  // Refused HTTP upgrades emit error before close; close remains the assertion.
  socket.on('error', () => undefined);
  const frames: unknown[] = [];
  const waiters: ((frame: unknown) => void)[] = [];
  socket.on('message', (raw: unknown) => {
    let frame: unknown;
    try {
      frame = JSON.parse(String(raw));
    } catch {
      frame = undefined;
    }
    const waiter = waiters.shift();
    if (waiter) waiter(frame);
    else frames.push(frame);
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
  const client: TestSocket = {
    send: (frame: unknown) => socket.send(JSON.stringify(frame)),
    next: async (timeoutMs = 2_000) => {
      const queued = frames.shift();
      if (queued !== undefined) return queued as Record<string, unknown>;
      const frame = await Promise.race([
        new Promise<unknown>((resolve) => waiters.push(resolve)),
        sleep(timeoutMs).then(() => null)
      ]);
      if (!frame || typeof frame !== 'object') throw new Error('timed out waiting for a frame');
      return frame as Record<string, unknown>;
    },
    until: async (predicate, timeoutMs = 2_000) => {
      const deadline = Date.now() + timeoutMs;
      const seen: Record<string, unknown>[] = [];
      for (;;) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error(`timed out waiting; saw ${JSON.stringify(seen)}`);
        const frame = await client.next(remaining);
        seen.push(frame);
        if (predicate(frame)) return seen;
      }
    },
    closed,
    close: () => socket.close()
  };
  cleanup.push(async () => socket.terminate());
  return client;
}

async function openRuntime(stack: Stack, cookie?: string): Promise<TestSocket> {
  const socket = connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL, cookie);
  await socket.next(); // connection.ready
  return socket;
}

function command(
  id: string,
  type: string,
  payload: unknown,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return { version: 1, kind: 'command', type, id, scope: 'collaboration', ...extra, payload };
}

describe('collaboration ws session lifetime revocation', () => {
  it('admits an authenticated run.start as the principal actor, replay-stable', async () => {
    const stack = await makeStack();
    const { handle } = await stack.mint({ title: 'authenticated admission' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    socket.send(
      command(
        'auth-run-1',
        'run.start',
        { input: { text: '以登录身份发起' }, requestKey: 'auth-run-001' },
        { collaborationId: handle }
      )
    );
    const ack = (await socket.until((frame) => frame['correlationId'] === 'auth-run-1')).at(-1)!;
    expect(ack['kind']).toBe('ack');
    // No ledger row is seeded: the run-snapshot window finds nothing and the
    // honest admission receipt comes back (the client accepts either).
    expect(ack['payload']).toMatchObject({
      accepted: true,
      collaborationId: handle,
      status: 'applied'
    });
    // The submission reached the unified surface: one input for this session,
    // per-input run key (the legacy token binds at ADMISSION, not delivery).
    expect(stack.port.submitted).toHaveLength(1);
    expect(stack.port.submitted[0]).toMatchObject({ prompt: '以登录身份发起' });
    expect(stack.port.submitted[0]!.idempotencyKey).toMatch(/^session-input:/);
    socket.close();
  });

  it('refuses run.submit for an authenticated non-member instead of trusting the tenant', async () => {
    const stack = await makeStack();
    // Owned by a DIFFERENT human: the principal authenticates fine but holds
    // no membership, so the role gate must refuse before any admission.
    const { handle } = await stack.mint({ title: 'foreign owner', ownerId: 'someone-else' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    socket.send(
      command(
        'nonmember-run-1',
        'run.start',
        { input: { text: '不该执行' }, requestKey: 'nonmember-001' },
        { collaborationId: handle }
      )
    );
    const denied = (await socket.until((frame) => frame['correlationId'] === 'nonmember-run-1')).at(
      -1
    )!;
    expect(denied['kind']).toBe('error');
    expect((denied['payload'] as { code: string }).code).toBe('forbidden');
    expect(stack.port.submitted).toHaveLength(0);
    socket.close();
  });

  it('keeps a live session working and open across background rechecks', async () => {
    const stack = await makeStack({ intervalMs: 40, timeoutMs: 500 });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    const { handle } = await stack.mint({ title: 'live session' });
    socket.send(
      command(
        'cmd-sub-1',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId: handle }
      )
    );
    const ack = await socket.until(
      (frame) => frame['correlationId'] === 'cmd-sub-1' && frame['kind'] === 'ack'
    );
    expect(ack.at(-1)?.['payload']).toMatchObject({ collaborationId: handle, subscribed: true });
    // Several background windows pass with a valid session: nothing closes.
    const outcome = await Promise.race([
      socket.closed.then(() => 'closed' as const),
      sleep(160).then(() => 'open' as const)
    ]);
    expect(outcome).toBe('open');
    socket.close();
  });

  it('closes an idle socket 1008 after logout within the revalidation window', async () => {
    const stack = await makeStack({ intervalMs: 30, timeoutMs: 500 });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    await stack.identity.logout(stack.sessionToken);
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008, reason: 'session revoked' });
  });

  it('closes sockets revoked by a password change on another session', async () => {
    const stack = await makeStack({ intervalMs: 30, timeoutMs: 500 });
    const second = await stack.identity.login({
      email: 'ws-session@example.com',
      password: PASSWORD,
      ip: '127.0.0.1',
      userAgent: 'vitest'
    });
    if (!second) throw new Error('second login failed');
    const other = connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL, stack.cookieFor(second.token));
    await other.next(); // connection.ready
    // Changing the password from session A revokes every other live session.
    const principal = await stack.identity.resolve(stack.sessionToken);
    if (!principal) throw new Error('Expected current account authentication');
    await stack.identity.changePassword(
      principal.authentication,
      PASSWORD,
      'a-different-passphrase-42'
    );
    const closed = await Promise.race([other.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008, reason: 'session revoked' });
  });

  it('closes a socket whose session TTL expired', async () => {
    const stack = await makeStack({ intervalMs: 40, timeoutMs: 500 });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    await stack.expireSession();
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008, reason: 'session revoked' });
  });

  it('closes a socket whose account was disabled', async () => {
    const stack = await makeStack({ intervalMs: 30, timeoutMs: 500 });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    await stack.suspendAccount();
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008, reason: 'session revoked' });
  });

  it('rejects a command that arrives after revocation without executing it', async () => {
    const stack = await makeStack({ intervalMs: 30_000, timeoutMs: 500 });
    const { handle } = await stack.mint({ title: 'post-revoke' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    // No background tick has run (interval far away): the pre-command gate is
    // what must catch this — the input must never be admitted.
    await stack.identity.logout(stack.sessionToken);
    socket.send(
      command(
        'cmd-post-revoke',
        'run.start',
        { input: { text: 'must not run' }, requestKey: 'post-revoke-001' },
        { collaborationId: handle }
      )
    );
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008 });
    expect(
      stack.port.submitted.filter((entry) => entry.idempotencyKey.includes('post-revoke-001'))
    ).toHaveLength(0);
  });

  it('never admits a command by a check that started before the command', async () => {
    // Deterministic overlap: background check #1 is held open (its read
    // snapshot predates the revocation, so it resolves to the stale truth)
    // while the command arrives. The gate must discard that stale success and
    // run its own check, whose read lands after the revocation.
    let validateCalls = 0;
    const firstStarted = deferred<void>();
    const firstVerdict = deferred<boolean>();
    const commandReceived = deferred<void>();
    let revoked = false;
    const stack = await makeStack({
      intervalMs: 5,
      timeoutMs: 5_000,
      onServerMessage: commandReceived.resolve,
      validate: async (token) => {
        validateCalls++;
        // The database read happens at check start: its verdict is the truth
        // as of that moment, even when the check is held open afterwards.
        if (validateCalls === 1) {
          firstStarted.resolve();
          return firstVerdict.promise;
        }
        return !revoked && (await stack.resolveSession(token)) !== null;
      }
    });
    const { handle } = await stack.mint({ title: 'stale check' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    await firstStarted.promise;
    socket.send(
      command(
        'cmd-stale-1',
        'run.start',
        { input: { text: 'stale vouch' }, requestKey: 'stale-vouch-001' },
        { collaborationId: handle }
      )
    );
    await commandReceived.promise;
    await nextTurn(); // drain the command handler's microtasks while check #1 is held
    expect(validateCalls).toBe(1); // no overlapping read while the gate waits
    revoked = true;
    firstVerdict.resolve(true); // deliberately stale successful read
    const closed = await Promise.race([socket.closed, sleep(3_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008 });
    expect(validateCalls).toBeGreaterThanOrEqual(2); // the command ran its own check
    expect(
      stack.port.submitted.filter((entry) => entry.idempotencyKey.includes('stale-vouch-001'))
    ).toHaveLength(0);
  });

  it('fails closed 1011 with a bounded close when the session check hangs', async () => {
    const stack = await makeStack({
      intervalMs: 30_000,
      timeoutMs: 200,
      validate: () => new Promise<boolean>(() => undefined)
    });
    const { handle } = await stack.mint({ title: 'hung check' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    socket.send(
      command(
        'cmd-hang-1',
        'run.start',
        { input: { text: 'hanging gate' }, requestKey: 'hung-gate-001' },
        { collaborationId: handle }
      )
    );
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1011, reason: 'session check failed' });
    expect(stack.port.submitted).toHaveLength(0);
  });

  it('fails closed 1011 on check errors, reporting a fixed non-sensitive message', async () => {
    const records: CapturedRecord[] = [];
    const stack = await makeStack({
      intervalMs: 30,
      timeoutMs: 500,
      records,
      validate: async () => {
        throw new Error(
          'psql: password authentication failed for user "keeco" at postgres://secret-host/db'
        );
      }
    });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1011, reason: 'session check failed' });
    const failures = records.filter(
      (record) => record.name === 'collaboration.ws_session.check_failed'
    );
    expect(failures).toHaveLength(1); // one failure, reported once
    expect(failures[0]?.message).toBe('session revalidation failed');
    expect(JSON.stringify(failures)).not.toContain('secret-host');
    expect(JSON.stringify(failures)).not.toContain('psql');
  });

  it('closes 1011 when identity is active but the upgrade carried no token', async () => {
    const stack = await makeStack({ intervalMs: 30_000, omitToken: true });
    const socket = connect(
      stack.url(RUNTIME_PATH),
      RUNTIME_PROTOCOL,
      stack.cookieFor(stack.sessionToken)
    );
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1011, reason: 'session token missing' });
  });

  it('bounds the command queue (1013) and drops queued work on close', async () => {
    const verdict = deferred<boolean>();
    const stack = await makeStack({
      intervalMs: 30_000,
      timeoutMs: 5_000,
      validate: () => verdict.promise
    });
    const { handle } = await stack.mint({ title: 'backlog' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    for (let index = 0; index < 40; index++) {
      socket.send(
        command(
          `cmd-flood-${index}`,
          'run.start',
          {
            input: { text: `flood ${index}` },
            requestKey: `flood-${String(index).padStart(3, '0')}`
          },
          { collaborationId: handle }
        )
      );
    }
    const closed = await Promise.race([socket.closed, sleep(4_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1013, reason: 'command backlog' });
    // Even a late successful verdict must not release any queued command.
    verdict.resolve(true);
    await nextTurn();
    expect(stack.port.submitted).toHaveLength(0);
  });

  it.each(['resolve', 'reject'] as const)(
    'ignores a late %s after the socket closes during revalidation',
    async (outcome) => {
      const started = deferred<void>();
      const verdict = deferred<boolean>();
      const records: CapturedRecord[] = [];
      let calls = 0;
      const stack = await makeStack({
        intervalMs: 20,
        timeoutMs: 150,
        records,
        validate: () => {
          calls++;
          started.resolve();
          return verdict.promise;
        }
      });
      const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
      await started.promise;
      socket.close();
      await socket.closed;
      // Let the original timeout and several polling ticks elapse while the
      // underlying store operation remains unresolved.
      await sleep(200);
      if (outcome === 'resolve') verdict.resolve(true);
      else verdict.reject(new Error('late private store error'));
      await nextTurn();
      expect(calls).toBe(1);
      expect(
        records.filter((record) => record.name.startsWith('collaboration.ws_session.'))
      ).toEqual([]);
    }
  );

  it('fails closed on a synchronous validator exception without exposing it', async () => {
    const records: CapturedRecord[] = [];
    const stack = await makeStack({
      intervalMs: 20,
      timeoutMs: 5_000,
      records,
      validate: () => {
        throw new Error('private connection details');
      }
    });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    expect(await Promise.race([socket.closed, sleep(1_000).then(() => null)])).toMatchObject({
      code: 1011
    });
    const failures = records.filter(
      (record) => record.name === 'collaboration.ws_session.check_failed'
    );
    expect(failures).toEqual([
      { name: 'collaboration.ws_session.check_failed', message: 'session revalidation failed' }
    ]);
  });

  it('revokes access even when diagnostics fail', async () => {
    const stack = await makeStack({ intervalMs: 20, failMonitor: true });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    await stack.identity.logout(stack.sessionToken);
    expect(await Promise.race([socket.closed, sleep(1_000).then(() => null)])).toMatchObject({
      code: 1008
    });
  });

  it('closes the read-only channel endpoint after logout too', async () => {
    const stack = await makeStack({ intervalMs: 30, timeoutMs: 500 });
    const { handle, sessionId } = await stack.mint({ title: 'channel revoke' });
    await stack.appendEvent(sessionId, { eventId: 'cr-1', type: 'input.accepted' });
    const socket = connect(
      stack.url(`${CHANNEL_PATH}?collaborationId=${handle}&afterSequence=0`),
      CHANNEL_PROTOCOL,
      stack.cookieFor(stack.sessionToken)
    );
    await socket.next(); // first replayed event: the connection is live
    await stack.identity.logout(stack.sessionToken);
    const closed = await Promise.race([socket.closed, sleep(2_000).then(() => null)]);
    expect(closed).toMatchObject({ code: 1008, reason: 'session revoked' });
  });

  it('does not expose another workspace to the same tenant member on either socket', async () => {
    const stack = await makeStack();
    const foreign = await stack.mint({ title: 'another workspace', workspaceId: 'ws-2' });
    const cookie = stack.cookieFor(stack.sessionToken);
    const channel = connect(
      stack.url(`${CHANNEL_PATH}?collaborationId=${foreign.handle}&afterSequence=0`),
      CHANNEL_PROTOCOL,
      cookie
    );
    expect(await Promise.race([channel.closed, sleep(2_000).then(() => null)])).toMatchObject({
      code: 1008,
      reason: 'collaboration not found'
    });

    const runtime = await openRuntime(stack, cookie);
    runtime.send(
      command(
        'cross-workspace',
        'collaboration.subscribe',
        { afterSequence: 0 },
        {
          collaborationId: foreign.handle
        }
      )
    );
    const denied = (
      await runtime.until((frame) => frame['correlationId'] === 'cross-workspace')
    ).at(-1)!;
    expect(denied['kind']).toBe('error');
    expect((denied['payload'] as { code: string }).code).toBe('collaboration_not_found');
    // No event tail was ever attached for the foreign session.
    expect(stack.store.readsOf(foreign.sessionId)).toBe(0);
    runtime.close();
  });

  it('leaves no late poll when the channel socket dies during setup', async () => {
    const stack = await makeStack({ intervalMs: 30_000 });
    stack.store.delays.resolveAlias = 80;
    const { handle, sessionId } = await stack.mint({ title: 'late channel sub' });
    const socket = connect(
      stack.url(`${CHANNEL_PATH}?collaborationId=${handle}&afterSequence=0`),
      CHANNEL_PROTOCOL,
      stack.cookieFor(stack.sessionToken)
    );
    await sleep(5);
    socket.close(); // dies while the alias lookup is still awaiting
    await sleep(400);
    // The setup continuation must unwind: no poll tail keeps reading the
    // session's events after the socket is gone (poll tick = 1s; the window
    // spans more than two full ticks).
    const reads = stack.store.readsOf(sessionId);
    const lastAt = stack.store.lastReadAt(sessionId);
    await sleep(2_300);
    expect(stack.store.readsOf(sessionId)).toBe(reads);
    expect(stack.store.lastReadAt(sessionId)).toBe(lastAt);
  });

  it('leaves no late poll when the runtime socket dies mid-replay', async () => {
    const stack = await makeStack({ intervalMs: 30_000 });
    stack.store.delays.listEvents = 60;
    const { handle, sessionId } = await stack.mint({ title: 'late runtime sub' });
    const socket = await openRuntime(stack, stack.cookieFor(stack.sessionToken));
    socket.send({
      version: 1,
      kind: 'command',
      type: 'connection.resume',
      id: 'cmd-resume-late',
      scope: 'connection',
      payload: { subscriptions: [{ collaborationId: handle, afterSequence: 0 }] }
    });
    await sleep(5);
    socket.close(); // dies while the replay head query is still awaiting
    await sleep(400);
    const reads = stack.store.readsOf(sessionId);
    const lastAt = stack.store.lastReadAt(sessionId);
    await sleep(2_300);
    expect(stack.store.readsOf(sessionId)).toBe(reads);
    expect(stack.store.lastReadAt(sessionId)).toBe(lastAt);
  });

  it.each([CHANNEL_PATH, RUNTIME_PATH])(
    'closes anonymous %s even without identity wiring',
    async (path) => {
      const stack = await makeStack({ intervalMs: 30, trustedLocal: true });
      const { handle } = await stack.mint({
        title: 'private local history',
        ownerId: 'legacy-web'
      });
      const socket = new WebSocket(
        stack.url(`${path}?collaborationId=${handle}`),
        path === CHANNEL_PATH ? CHANNEL_PROTOCOL : RUNTIME_PROTOCOL
      );
      const frames: unknown[] = [];
      socket.on('message', (data) => frames.push(JSON.parse(data.toString())));
      const code = await new Promise<number>((resolve, reject) => {
        socket.on('close', resolve);
        socket.on('error', reject);
      });
      expect(code).toBe(1008);
      expect(frames).toEqual([]);
      expect(stack.port.submitted).toHaveLength(0);
    }
  );
});

describe('production wiring (buildApp)', () => {
  it('refuses the legacy WS upgrade outright on the no-database profile', async () => {
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: SCOPE.tenantId
    });
    await identity.createUser({
      email: 'wiring@example.com',
      displayName: 'Wiring User',
      password: PASSWORD
    });
    const config = configSchema.parse({ logging: { level: 'silent' } });
    const built = await buildApp(config, { identity });
    const app: FastifyInstance = built.app;
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    if (!address || typeof address === 'string') throw new Error('expected tcp address');
    const port = address.port;
    cleanup.push(async () => app.close());

    const loginResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'wiring@example.com', password: PASSWORD }
    });
    expect(loginResponse.statusCode).toBe(401);
    expect(loginResponse.cookies).toEqual([]);
    const cookie = `${COOKIE_NAME}=unissued-token`;

    // US11 slice (b): the WS registration is pool-gated on the compat layer,
    // and the no-database profile composes none — so the upgrade must be
    // REFUSED (never a half-open translator with nothing behind it). The
    // revocation budget itself is proven by the internal-stack cases above
    // over the arbiter mirrored from app.ts; the real-pool WS lanes live in
    // the collaboration PG suites.
    const socket = connect(`ws://127.0.0.1:${port}${RUNTIME_PATH}`, RUNTIME_PROTOCOL, cookie);
    const outcome = await Promise.race([
      socket.closed.then(() => 'refused' as const),
      sleep(2_000).then(() => 'established' as const)
    ]);
    expect(outcome).toBe('refused');
  });
});

describe('C1 compatibility websocket history policy', () => {
  it.each(['channel', 'runtime'] as const)(
    'filters private and pre-invitation events on %s replay',
    async (surface) => {
      const stack = await makeStack();
      const { handle, sessionId } = await stack.mint({
        title: 'restricted history',
        ownerId: 'other-owner'
      });
      await stack.store.addMembership({
        tenantId: SCOPE.tenantId,
        sessionId,
        principalType: 'human',
        principalId: stack.userId,
        role: 'viewer',
        historyGrant: false,
        historyFromInputSeq: 3,
        now: new Date()
      });
      await stack.store.appendEvents(
        { tenantId: SCOPE.tenantId },
        sessionId,
        [
          { name: 'past-secret', seq: 1, audience: 'members' as const },
          { name: 'owner-secret', seq: 3, audience: 'owner' as const },
          { name: 'visible', seq: 3, audience: 'members' as const }
        ].map(({ name, seq, audience }) => ({
          eventId: name,
          type: 'input.accepted',
          source: { kind: 'session', id: sessionId, eventId: name },
          actor: { type: 'human' as const, id: 'other-owner' },
          audience,
          payload: { sourceInputSeq: seq, excerpt: name },
          occurredAt: new Date()
        }))
      );
      const cookie = stack.cookieFor(stack.sessionToken);
      const socket =
        surface === 'channel'
          ? connect(
              stack.url(`${CHANNEL_PATH}?collaborationId=${handle}&afterSequence=0`),
              CHANNEL_PROTOCOL,
              cookie
            )
          : await openRuntime(stack, cookie);
      if (surface === 'runtime')
        socket.send(
          command(
            'restricted-subscribe',
            'collaboration.subscribe',
            { afterSequence: 0 },
            { collaborationId: handle }
          )
        );
      const frames = await socket.until((frame) => JSON.stringify(frame).includes('visible'));
      expect(JSON.stringify(frames)).not.toContain('past-secret');
      expect(JSON.stringify(frames)).not.toContain('owner-secret');
      socket.close();
    }
  );
});
