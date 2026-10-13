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
 * P06 legacy runtime commands — US11 slice (b): the retired outer-run
 * NEGOTIATION matrix. Entry plans, plugin selection, capability modes,
 * runtime modes, permission modes, waiting-input answers, approvals, steering
 * and compaction all retired with the collaboration aggregate; this suite
 * pins that every retired surface refuses with its honest code (never an ack
 * that silently dropped the client's selection) and that the fields the v1
 * REST face already records as accepted-then-dropped (agents, model /
 * permission / context preferences) behave identically here. The full
 * protocol/receipt/revocation behavior lives in collaboration-ws.test.ts and
 * collaboration-ws-session.test.ts; data translation in the PG suites.
 *
 * Test-stack note: same canned-pool idiom as collaboration-ws.test.ts — the
 * pool serves only the agent_runs reads (plus one collaborations row for the
 * readonly retirement case); real SQL is pinned in collaboration-compat.pg.
 */

const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };
const OWNER = 'user-1';
const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const PROMPT_MAX_CHARS = 65_536;

interface CannedRun {
  id: string;
  status: string;
  input: unknown;
  sessionId?: string;
}

/** Canned pool: agent_runs for translated reads, one collaborations row for readonly. */
class CannedPool {
  readonly runs = new Map<string, CannedRun>();
  readonly collaborations = new Map<string, Record<string, unknown>>();

  async query(text: string, _values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
    const sql = text.replace(/\s+/g, ' ');
    if (sql.includes('FROM collaborations')) {
      const row = this.collaborations.get(String(_values?.[0]));
      return { rows: row && row['tenant_id'] === _values?.[1] ? [row] : [] };
    }
    if (sql.includes('FROM collaboration_participants'))
      return {
        rows: [
          {
            id: 'historical-owner',
            principal_id: OWNER,
            role: 'owner',
            status: 'active',
            added_by: OWNER,
            updated_at: new Date()
          }
        ]
      };
    if (!sql.includes('FROM agent_runs')) return { rows: [] };
    const all = [...this.runs.values()];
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

/** Scripted execution port: records admitted prompts verbatim. */
class ScriptedPort implements SessionExecutionPort {
  readonly submitted: { idempotencyKey: string; prompt: string; kind: string }[] = [];

  async preflight() {
    return { ok: true as const };
  }

  async submitRun(input: {
    idempotencyKey: string;
    prompt: string;
    actor: SessionActorRef;
    kind: 'advance' | 'steer' | 'queue' | 'context';
  }) {
    this.submitted.push({
      idempotencyKey: input.idempotencyKey,
      prompt: input.prompt,
      kind: input.kind
    });
    return { outcome: 'created' as const, runId: `run-${this.submitted.length}` };
  }

  async cancelRun() {
    return true;
  }
}

interface Stack {
  url: (path: string) => string;
  compat: CollaborationCompat;
  store: InMemorySessionStore;
  admission: InMemorySessionAdmission;
  sessions: SessionService;
  port: ScriptedPort;
  pool: CannedPool;
  close: () => Promise<void>;
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function makeStack(): Promise<Stack> {
  const runtime: PlatformRuntime = await createPlatformRuntime(64);
  const core = createMemorySessionCore();
  const store = new InMemorySessionStore(core);
  const admission = new InMemorySessionAdmission(core);
  const port = new ScriptedPort();
  const sessions = new SessionService({ store, admission, execution: port });
  const pool = new CannedPool();
  const compat = new CollaborationCompat({ store, pool: pool as unknown as Pool, sessions });
  const app: FastifyInstance = Fastify({ logger: false });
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
  // Protocol fixture supplies the owner already verified by an upstream auth layer.
  registerCollaborationWebSockets(app, {
    compat,
    monitor: runtime.monitor,
    kickExecution: () => {},
    tenantId: SCOPE.tenantId,
    workspaceId: SCOPE.workspaceId
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('expected tcp address');
  const stack: Stack = {
    url: (path) => `ws://127.0.0.1:${address.port}${path}`,
    compat,
    store,
    admission,
    sessions,
    port,
    pool,
    close: async () => {
      await app.close();
      await runtime.close();
    }
  };
  cleanup.push(stack.close);
  return stack;
}

async function makeCollaboration(stack: Stack, title = 'p06 matrix'): Promise<string> {
  const minted = await stack.compat.mint({
    tenantId: SCOPE.tenantId,
    workspaceId: SCOPE.workspaceId,
    ownerId: OWNER,
    title
  });
  return minted.handle;
}

class TestSocket {
  readonly socket: WebSocket;
  private readonly frames: unknown[] = [];
  private readonly waiters: ((frame: unknown) => void)[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (raw: unknown) => {
      let frame: unknown;
      try {
        frame = JSON.parse(typeof raw === 'string' ? raw : String(raw));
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
    const client = new TestSocket(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', (error: Error) => reject(error));
    });
    return client;
  }

  send(frame: unknown): void {
    this.socket.send(JSON.stringify(frame));
  }

  private receive(): Promise<unknown> {
    const queued = this.frames.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async next(timeoutMs = 2_000): Promise<Record<string, unknown>> {
    const frame = await Promise.race([this.receive(), sleep(timeoutMs).then(() => null)]);
    if (!frame || typeof frame !== 'object') throw new Error('timed out waiting for a frame');
    return frame as Record<string, unknown>;
  }

  async until(predicate: (frame: Record<string, unknown>) => boolean, timeoutMs = 2_000) {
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

async function openRuntime(stack: Stack): Promise<TestSocket> {
  const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
  await socket.next(); // connection.ready
  return socket;
}

describe('P06 legacy runtime commands (retired negotiation matrix)', () => {
  it.each([
    ['run.start', { plugins: ['keeco-office'], input: { text: 'hi' } }, 'plugin_selection_retired'],
    ['run.start', { capabilityMode: 'auto', input: { text: 'hi' } }, 'plugin_selection_retired'],
    ['run.start', { planRef: 'plan-1', input: { text: 'hi' } }, 'plan_surface_retired'],
    [
      'run.start',
      { input: { text: 'hi', grants: [{ documentId: 'doc-1' }] } },
      'office_grant_retired'
    ],
    [
      'run.start',
      { grants: [{ documentId: 'doc-1' }], input: { text: 'hi' } },
      'office_grant_retired'
    ],
    [
      'message.send',
      { plugins: ['keeco-office'], input: { text: 'hi' } },
      'plugin_selection_retired'
    ],
    [
      'message.send',
      { input: { text: 'hi', grants: [{ documentId: 'doc-1' }] } },
      'office_grant_retired'
    ],
    [
      'input.append',
      { mode: 'queue', input: { text: 'hi', grants: [{ documentId: 'doc-1' }] } },
      'office_grant_retired'
    ],
    [
      'input.append',
      { mode: 'queue', plugins: ['keeco-office'], input: { text: 'hi' } },
      'plugin_selection_retired'
    ],
    ['input.append', { mode: 'steer', input: { text: 'hi' } }, 'steer_retired'],
    ['input.provide', { input: { text: 'answer' } }, 'interaction_surface_retired'],
    ['approval.decide', { input: { text: 'approved' } }, 'interaction_surface_retired'],
    ['plan.draft', {}, 'plan_surface_retired'],
    ['plan.get', {}, 'plan_surface_retired'],
    ['plan.confirm', {}, 'plan_surface_retired'],
    ['context.compact', {}, 'context_compact_retired']
  ])('refuses %s with %s when the retired negotiation is present', async (type, payload, code) => {
    const stack = await makeStack();
    const handle = await makeCollaboration(stack);
    const socket = await openRuntime(stack);
    const extra: Record<string, unknown> = { collaborationId: handle };
    if (type === 'input.provide' || type === 'approval.decide') extra['runId'] = 'run-r';
    socket.send(command(`m-${type}-${String(code)}`, type, payload, extra));
    const rejected = await socket.until(
      (frame) => frame['kind'] === 'error' && frame['type'] === 'command.rejected'
    );
    expect(rejected.at(-1)!['payload']).toMatchObject({ code });
    // The refusal is honest: nothing was admitted behind it.
    expect(stack.port.submitted).toHaveLength(0);
    socket.close();
  });

  it('refuses run.retry with the retirement code even for a live translated run', async () => {
    const stack = await makeStack();
    const minted = await stack.compat.mint({
      tenantId: SCOPE.tenantId,
      workspaceId: SCOPE.workspaceId,
      ownerId: OWNER,
      title: 'retry lane'
    });
    stack.pool.runs.set('run-r', {
      id: 'run-r',
      status: 'running',
      input: { prompt: '在跑' },
      sessionId: minted.sessionId
    });
    const socket = await openRuntime(stack);
    socket.send(
      command('m-retry', 'run.retry', {}, { collaborationId: minted.handle, runId: 'run-r' })
    );
    const rejected = await socket.until(
      (frame) => frame['kind'] === 'error' && frame['correlationId'] === 'm-retry'
    );
    expect(rejected.at(-1)!['payload']).toMatchObject({ code: 'retry_retired' });
    socket.close();
  });

  it('accepts and drops agent and preference fields without touching the admitted prompt', async () => {
    const stack = await makeStack();
    const handle = await makeCollaboration(stack);
    const socket = await openRuntime(stack);
    socket.send(
      command(
        'drop-1',
        'run.start',
        {
          requestKey: 'rk-drop',
          agents: ['agent-alpha', 'agent-beta'],
          modelPreference: 'choice-b',
          permissionMode: 'workspace_standard',
          contextPolicy: { window: 'wide' },
          input: { text: '只保留这句话' }
        },
        { collaborationId: handle }
      )
    );
    const acked = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'drop-1'
    );
    expect(acked.at(-1)!['payload']).toMatchObject({ accepted: true, collaborationId: handle });
    // The v1-face precedent, WS-side: preferences are schema-accepted then
    // dropped — the admitted prompt is EXACTLY the text, nothing glued on.
    expect(stack.port.submitted).toHaveLength(1);
    expect(stack.port.submitted[0]!.prompt).toBe('只保留这句话');
    socket.close();
  });

  it('keeps the legacy validation bounds and codes for prompts and appends', async () => {
    const stack = await makeStack();
    const handle = await makeCollaboration(stack);
    const socket = await openRuntime(stack);
    const expectCode = async (
      id: string,
      type: string,
      payload: unknown,
      code: string,
      extra: Record<string, unknown> = {}
    ): Promise<void> => {
      socket.send(command(id, type, payload, { collaborationId: handle, ...extra }));
      const rejected = await socket.until(
        (frame) => frame['kind'] === 'error' && frame['correlationId'] === id
      );
      expect(rejected.at(-1)!['payload']).toMatchObject({ code });
    };
    await expectCode('empty-1', 'run.start', { input: { text: '   ' } }, 'command_invalid');
    await expectCode(
      'long-1',
      'run.start',
      { input: { text: 'x'.repeat(PROMPT_MAX_CHARS + 1) } },
      'command_invalid'
    );
    await expectCode(
      'mode-1',
      'input.append',
      { mode: 'teleport', input: { text: 'hi' } },
      'collaboration_input_invalid'
    );
    await expectCode(
      'source-1',
      'input.append',
      { mode: 'queue', source: 'carrier-pigeon', input: { text: 'hi' } },
      'collaboration_input_invalid'
    );
    await expectCode(
      'cmid-1',
      'input.append',
      { mode: 'queue', clientMessageId: 'x'.repeat(257), input: { text: 'hi' } },
      'collaboration_input_invalid'
    );
    // A maximal VALID prompt still admits (the bound is inclusive).
    socket.send(
      command('maxok-1', 'message.send', {
        requestKey: 'rk-maxok',
        input: { text: 'y'.repeat(PROMPT_MAX_CHARS) }
      })
    );
    const okMax = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'maxok-1'
    );
    expect(okMax.at(-1)!['payload']).toMatchObject({ accepted: true });
    socket.close();
  });

  it('routes queue/auto appends through admission with mode-faithful receipts', async () => {
    const stack = await makeStack();
    const handle = await makeCollaboration(stack);
    const socket = await openRuntime(stack);
    socket.send(
      command(
        'q-1',
        'input.append',
        { mode: 'queue', clientMessageId: 'cm-q', input: { text: '排队' } },
        { collaborationId: handle }
      )
    );
    const queued = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'q-1'
    );
    expect(queued.at(-1)!['payload']).toMatchObject({
      accepted: true,
      requestedMode: 'queue',
      clientMessageId: 'cm-q',
      status: 'applied'
    });
    socket.send(
      command(
        'a-1',
        'input.append',
        { mode: 'auto', clientMessageId: 'cm-a', input: { text: '自动' } },
        { collaborationId: handle }
      )
    );
    const auto = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'a-1'
    );
    expect(auto.at(-1)!['payload']).toMatchObject({ requestedMode: 'auto' });
    // Auto cannot overtake an earlier queued input. Both are admitted, but
    // only the scheduler may claim the head of this Session's queue.
    expect(stack.port.submitted).toHaveLength(0);
    const resolved = await stack.compat.resolve(SCOPE.tenantId, handle);
    if (resolved?.disposition !== 'translated') throw new Error('expected Session alias');
    expect(await stack.admission.listInputs(SCOPE, resolved.sessionId)).toMatchObject([
      { kind: 'queue', status: 'queued' },
      { kind: 'advance', status: 'queued' }
    ]);
    expect(await stack.sessions.resumeSession(SCOPE, resolved.sessionId)).toBe(true);
    expect(stack.port.submitted).toHaveLength(1);
    expect(stack.port.submitted[0]).toMatchObject({ prompt: '排队', kind: 'queue' });
    expect(stack.port.submitted[0]!.idempotencyKey).toMatch(/^session-input:/);

    // Auto still starts an advance immediately when the target Session has
    // no older queued work. Client message ids remain admission dedupe keys.
    const idleHandle = await makeCollaboration(stack, 'idle auto');
    socket.send(
      command(
        'a-idle',
        'input.append',
        { mode: 'auto', clientMessageId: 'cm-idle', input: { text: '空闲自动' } },
        { collaborationId: idleHandle }
      )
    );
    const idle = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'a-idle'
    );
    expect(idle.at(-1)!['payload']).toMatchObject({ accepted: true, requestedMode: 'auto' });
    expect(stack.port.submitted).toHaveLength(2);
    expect(stack.port.submitted[1]).toMatchObject({ prompt: '空闲自动', kind: 'advance' });
    socket.close();
  });

  it('replays an accepted receipt by command id and refuses signature reuse', async () => {
    const stack = await makeStack();
    const handle = await makeCollaboration(stack);
    const socket = await openRuntime(stack);
    socket.send(
      command(
        'replay-1',
        'message.send',
        { requestKey: 'rk-replay', input: { text: '只收一次' } },
        { collaborationId: handle }
      )
    );
    const first = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'replay-1'
    );
    const firstId = first.at(-1)!['id'];
    // Same id + same payload: the accepted receipt replays (fresh envelope
    // id — the legacy client treats it as a new frame), still ONE submission.
    socket.send(
      command(
        'replay-1',
        'message.send',
        { requestKey: 'rk-replay', input: { text: '只收一次' } },
        { collaborationId: handle }
      )
    );
    const second = await socket.until((frame) => frame['kind'] === 'ack');
    expect(second.at(-1)!['id']).not.toBe(firstId);
    expect(stack.port.submitted).toHaveLength(1);
    // Same id + changed payload: never let a new request borrow the old id.
    socket.send(
      command(
        'replay-1',
        'message.send',
        { requestKey: 'rk-other', input: { text: '换内容' } },
        { collaborationId: handle }
      )
    );
    const conflict = await socket.until((frame) => frame['kind'] === 'error');
    expect(conflict.at(-1)!['payload']).toMatchObject({ code: 'command_id_conflict' });
    socket.close();
  });

  it('refuses writes on a readonly historical row with the retirement code', async () => {
    const stack = await makeStack();
    // A historical collaborations row with no session binding (and no alias)
    // resolves READONLY: the retirement-period contract — reads stay, the
    // outer-run ladder refuses.
    stack.pool.collaborations.set('colb_hist_001', {
      id: 'colb_hist_001',
      tenant_id: SCOPE.tenantId,
      workspace_id: SCOPE.workspaceId,
      kind: 'group',
      purpose: 'general',
      title: 'historical',
      session_id: null,
      version: 1,
      created_at: new Date(),
      updated_at: new Date()
    });
    const socket = await openRuntime(stack);
    socket.send(
      command(
        'hist-1',
        'run.start',
        { requestKey: 'rk-hist', input: { text: '旧空间的请求' } },
        { collaborationId: 'colb_hist_001' }
      )
    );
    const rejected = await socket.until(
      (frame) => frame['kind'] === 'error' && frame['correlationId'] === 'hist-1'
    );
    expect(rejected.at(-1)!['payload']).toMatchObject({ code: 'collaboration_retired' });
    expect(stack.port.submitted).toHaveLength(0);
    socket.close();
  });
});
