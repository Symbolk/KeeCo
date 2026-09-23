import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import {
  AgentRunService,
  EchoModelAdapter,
  InMemoryRunStore,
  LocalTrustedTarget,
  builtinTestCapabilities,
  type ModelClient
} from '@keeco/agent-runtime';
import { CollaborationService, InMemoryCollaborationStore } from '@keeco/collaboration';
import { newEntityId } from '@keeco/ids';
import { createPlatformRuntime, type PlatformRuntime } from '../apps/api/src/runtime.js';
import {
  CHANNEL_PROTOCOL,
  RUNTIME_PROTOCOL,
  registerCollaborationWebSockets
} from '../apps/api/src/collaboration-ws.js';

/**
 * Legacy collaboration WebSocket compatibility: the two old-frontend endpoints
 * exercised over real sockets against the collaboration service. The frame
 * assertions mirror the legacy client transports' validation rules (actor
 * presence, version-1 envelopes, correlation ids, sequence cursors) — anything
 * the old client would silently drop is a compatibility bug here.
 */

const SCOPE = { tenantId: 'tenant-a', workspaceId: 'ws-1' };
const CHANNEL_PATH = '/api/self/v1/collaboration-channel';
const RUNTIME_PATH = '/api/self/v1/collaboration-runtime-channel';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Stack {
  app: FastifyInstance;
  url: (path: string) => string;
  collab: CollaborationService;
  runtime: PlatformRuntime;
  close: () => Promise<void>;
}

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function makeStack(model: ModelClient = new EchoModelAdapter()): Promise<Stack> {
  const runtime = await createPlatformRuntime(64);
  const makeId = () => newEntityId();
  const runStore = new InMemoryRunStore();
  const runs = new AgentRunService({
    store: runStore,
    targets: [new LocalTrustedTarget(model, builtinTestCapabilities())],
    authority: 'ws-test',
    scope: SCOPE,
    workerId: 'w1',
    leaseTtlMs: 60_000,
    now: () => new Date(),
    makeId
  });
  const collab = new CollaborationService({
    store: new InMemoryCollaborationStore(),
    runs,
    runLedger: runStore,
    scope: SCOPE,
    now: () => new Date(),
    makeId
  });
  const app = Fastify({ logger: false });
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
    service: collab,
    monitor: runtime.monitor,
    // Test-stack kick: same fire-and-forget semantics the app's single-flight
    // pump provides in production assembly.
    kickExecution: () => {
      void (async () => {
        await runs.dispatchAll();
        await collab.reconcileAll();
      })().catch(() => {});
    }
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('expected tcp address');
  const stack: Stack = {
    app,
    url: (path: string) => `ws://127.0.0.1:${address.port}${path}`,
    collab,
    runtime,
    close: async () => {
      await app.close();
      await runtime.close();
    }
  };
  cleanup.push(stack.close);
  return stack;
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

async function makeCollaboration(collab: CollaborationService): Promise<string> {
  const created = await collab.createCollaboration({
    kind: 'group',
    purpose: 'general',
    title: 'ws compat suite',
    ownerId: 'user-1'
  });
  return created.id;
}

function command(id: string, type: string, payload: unknown, extra: Record<string, unknown> = {}) {
  return { version: 1, kind: 'command', type, id, scope: 'collaboration', ...extra, payload };
}

describe('legacy collaboration WebSocket compatibility', () => {
  it('serves the collaboration channel with backlog replay and live tail', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    await stack.collab.postMessage({
      collaborationId,
      type: 'text',
      authorType: 'human',
      authorId: 'user-1',
      content: 'backlog message'
    });

    const socket = await TestSocket.connect(
      stack.url(`${CHANNEL_PATH}?collaborationId=${collaborationId}&afterSequence=0`),
      CHANNEL_PROTOCOL
    );
    const first = await socket.next();
    expect(first).toMatchObject({
      eventId: `${collaborationId}:1`,
      collaborationId,
      sequence: 1,
      type: 'collaboration.created',
      occurredAt: expect.any(String)
    });
    expect(first['actor']).toEqual({ type: 'service', id: 'keeco' });
    expect(first['payload']).toEqual(expect.any(Object));
    const second = await socket.next();
    const third = await socket.next();
    expect(second['type']).toBe('participant.added');
    expect(third).toMatchObject({ type: 'message.posted', sequence: 3 });

    // Live tail: appended rows arrive without a reconnect.
    await stack.collab.postMessage({
      collaborationId,
      type: 'text',
      authorType: 'human',
      authorId: 'user-1',
      content: 'live message'
    });
    const live = await socket.next();
    expect(live).toMatchObject({ type: 'message.posted', sequence: 4 });
    socket.close();

    // Resume from a cursor only replays rows after it.
    const resumed = await TestSocket.connect(
      stack.url(`${CHANNEL_PATH}?collaborationId=${collaborationId}&afterSequence=2`),
      CHANNEL_PROTOCOL
    );
    const afterTwo = await resumed.next();
    expect(afterTwo['sequence']).toBe(3);
    expect((await resumed.next())['sequence']).toBe(4);
    resumed.close();
  });

  it('refuses upgrades and connections with wrong subprotocols', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    // Unknown protocol: the upgrade itself is refused server-wide.
    await TestSocket.expectRejection(
      stack.url(`${CHANNEL_PATH}?collaborationId=${collaborationId}`),
      'tlaic.unknown.v9'
    );
    // The runtime protocol upgrades but the channel route rejects it.
    const mismatched = new WebSocket(
      stack.url(`${CHANNEL_PATH}?collaborationId=${collaborationId}`),
      RUNTIME_PROTOCOL
    );
    const closed = new Promise<number>((resolve) =>
      mismatched.once('close', (code) => resolve(code))
    );
    mismatched.once('open', () => undefined);
    expect(await closed).toBe(1008);
  });

  it('speaks the runtime channel handshake, subscriptions and run.start', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    const ready = await socket.next();
    expect(ready).toMatchObject({
      version: 1,
      kind: 'event',
      type: 'connection.ready',
      scope: 'connection'
    });
    expect(ready['payload']).toEqual({
      connectionId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/) as unknown,
      protocol: RUNTIME_PROTOCOL,
      heartbeatSeconds: 20
    });

    socket.send(
      command('cmd-sub-1', 'collaboration.subscribe', { afterSequence: 0 }, { collaborationId })
    );
    const frames = await socket.until((frame) => frame['kind'] === 'ack');
    // Replay came before the ack and in durable sequence order.
    const types = frames.map((frame) => frame['type']);
    expect(types.slice(0, 2)).toEqual(['collaboration.created', 'participant.added']);
    const ack = frames.at(-1)!;
    expect(ack).toMatchObject({
      kind: 'ack',
      type: 'command.accepted',
      correlationId: 'cmd-sub-1',
      scope: 'collaboration',
      collaborationId
    });
    expect(ack['payload']).toEqual({ collaborationId, subscribed: true });
    const replayed = frames[0]!;
    expect(replayed).toMatchObject({
      version: 1,
      kind: 'event',
      scope: 'collaboration',
      collaborationId,
      sequence: 1,
      id: `${collaborationId}:1`
    });

    socket.send(
      command(
        'cmd-start-1',
        'run.start',
        {
          input: { text: 'ws compat run' },
          requestKey: 'ws-start-0001'
        },
        { collaborationId }
      )
    );
    const runFrames = await socket.until(
      (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'cmd-start-1'
    );
    const startAck = runFrames.at(-1)!;
    const payload = startAck['payload'] as Record<string, unknown>;
    expect(payload['collaborationId']).toBe(collaborationId);
    expect(String(payload['runId'])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    // The ack run snapshot satisfies the legacy client's mandatory fields.
    const run = payload['run'] as Record<string, unknown>;
    expect(run['status']).toBe('running');
    expect(run['collaborationMode']).toBe('adaptive');
    expect(run['goal']).toEqual(expect.any(Object));
    expect(Array.isArray(run['steps'])).toBe(true);
    expect(run['usage']).toEqual(expect.any(Object));
    expect(run['createdAt']).toEqual(expect.any(String));
    const presentation = run['presentation'] as Record<string, unknown>;
    expect(presentation['lifecycle']).toBe('active');
    expect(presentation['stage']).toEqual(expect.any(Number));
    expect(presentation['allowedActions']).toEqual(['pause', 'cancel']);

    // The durable lifecycle events stream with embedded run views and
    // ascending sequences, ending at the settled fact.
    const lifecycle = await socket.until(
      (frame) => frame['type'] === 'run.succeeded' && frame['runId'] === payload['runId']
    );
    const sequences = lifecycle.map((frame) => frame['sequence'] as number);
    expect([...sequences].sort((a, b) => a - b)).toEqual(sequences);
    for (const frame of lifecycle) {
      if (frame['kind'] !== 'event') continue;
      expect(frame['version']).toBe(1);
      expect(frame['collaborationId']).toBe(collaborationId);
      const embedded = (frame['payload'] as Record<string, unknown>)['run'];
      if (frame['runId']) expect(embedded).toEqual(expect.any(Object));
    }
    // The unchanged client uses requestKey as its transport command ID. An
    // identical resend on this connection must replay the durable admission.
    socket.send(
      command(
        'cmd-start-1',
        'run.start',
        { input: { text: 'ws compat run' }, requestKey: 'ws-start-0001' },
        { collaborationId }
      )
    );
    const replay = (
      await socket.until(
        (frame) => frame['kind'] === 'ack' && frame['correlationId'] === 'cmd-start-1'
      )
    ).at(-1)!;
    expect((replay['payload'] as Record<string, unknown>)['runId']).toBe(payload['runId']);
    socket.send(
      command(
        'cmd-start-1',
        'run.start',
        { input: { text: 'different request' }, requestKey: 'ws-start-0001' },
        { collaborationId }
      )
    );
    const changedPayload = (
      await socket.until(
        (frame) => frame['kind'] === 'error' && frame['correlationId'] === 'cmd-start-1'
      )
    ).at(-1)!;
    expect(changedPayload['payload']).toMatchObject({ code: 'command_id_conflict' });
    socket.close();
  });

  it('maps run control commands with acks and rejection envelopes', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const submitted = await stack.collab.submitRun({
      collaborationId,
      requestKey: 'ws-control-01',
      prompt: 'controlled run'
    });
    if (submitted.outcome !== 'created') throw new Error('expected created');

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready

    socket.send(
      command(
        'cmd-pause-1',
        'run.pause',
        {},
        {
          collaborationId,
          runId: submitted.run.id
        }
      )
    );
    const paused = (await socket.until((frame) => frame['correlationId'] === 'cmd-pause-1')).at(
      -1
    )!;
    expect(paused['kind']).toBe('ack');
    expect(paused['payload']).toMatchObject({
      collaborationId,
      runId: submitted.run.id,
      state: 'paused'
    });
    expect((paused['payload'] as Record<string, unknown>)['presentation']).toEqual(
      expect.any(Object)
    );

    // Terminal refusal: cancel after the run settled is a 409-class rejection.
    await stack.collab.command(submitted.run.id, 'continue');
    await stack.collab.reconcile(submitted.run.id);
    socket.send(
      command(
        'cmd-cancel-1',
        'run.cancel',
        {},
        {
          collaborationId,
          runId: submitted.run.id
        }
      )
    );
    const refused = (await socket.until((frame) => frame['correlationId'] === 'cmd-cancel-1')).at(
      -1
    )!;
    expect(refused['kind']).toBe('error');
    expect(refused['payload']).toMatchObject({ code: 'run-terminal', retryable: false });

    // Unknown run / unknown command / invalid input.append / id conflicts.
    socket.send(command('cmd-x-1', 'run.cancel', {}, { collaborationId, runId: 'crun_nope' }));
    const missing = (await socket.until((frame) => frame['correlationId'] === 'cmd-x-1')).at(-1)!;
    expect(missing['payload']).toMatchObject({ code: 'run_not_found' });

    socket.send(command('cmd-x-2', 'plan.dream', {}, { collaborationId }));
    const unknown = (await socket.until((frame) => frame['correlationId'] === 'cmd-x-2')).at(-1)!;
    expect(unknown['payload']).toMatchObject({ code: 'command_unknown' });

    // P06: input.append is implemented now — a malformed payload is rejected
    // with the legacy input-validation code instead of command_unsupported.
    socket.send(command('cmd-x-3', 'input.append', { mode: 'steer' }, { collaborationId }));
    const invalidInput = (await socket.until((frame) => frame['correlationId'] === 'cmd-x-3')).at(
      -1
    )!;
    expect(invalidInput['payload']).toMatchObject({ code: 'collaboration_input_invalid' });

    // A reused command id is a conflict even when the command would otherwise
    // be valid — the old server deduped transport ids this way.
    socket.send(
      command('cmd-pause-1', 'run.pause', {}, { collaborationId, runId: submitted.run.id })
    );
    const conflict = (
      await socket.until(
        (frame) => frame['correlationId'] === 'cmd-pause-1' && frame['kind'] === 'error'
      )
    ).at(-1)!;
    expect(conflict['payload']).toMatchObject({ code: 'command_id_conflict' });
    socket.close();
  });

  it('restores subscriptions through connection.resume with replay', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    await stack.collab.postMessage({
      collaborationId,
      type: 'text',
      authorType: 'human',
      authorId: 'user-1',
      content: 'before reconnect'
    });

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send({
      version: 1,
      kind: 'command',
      type: 'connection.resume',
      id: 'cmd-resume-1',
      scope: 'connection',
      payload: { subscriptions: [{ collaborationId, afterSequence: 0 }] }
    });
    const frames = await socket.until((frame) => frame['kind'] === 'ack');
    const types = frames.map((frame) => frame['type']);
    expect(types[0]).toBe('replay.started');
    expect(types.at(-2)).toBe('replay.completed');
    expect(types.at(-1)).toBe('command.accepted');
    const ack = frames.at(-1)!;
    expect(ack['payload']).toEqual({
      accepted: true,
      results: [{ collaborationId, subscribed: true }]
    });
    const completed = frames.at(-2)!;
    expect(completed['payload']).toEqual({ lastSequence: expect.any(Number) as unknown });
    // All four durable rows were replayed between the replay markers.
    const replayed = frames.filter((frame) => frame['kind'] === 'event' && frame['sequence']);
    expect(replayed.map((frame) => frame['sequence'])).toEqual([1, 2, 3]);
    socket.close();
  });

  it('projects one durable run once across its historical replay events', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const submitted = await stack.collab.submitRun({
      collaborationId,
      requestKey: 'ws-replay-cache-01',
      prompt: 'historical run'
    });
    if (submitted.outcome !== 'created') throw new Error('expected created run');
    await stack.collab.command(submitted.run.id, 'pause');
    const eventPage = await stack.collab.listEvents(collaborationId, 0, 100);
    const runEvents = eventPage.events.filter(
      (event) => (event.payload as { runId?: string }).runId === submitted.run.id
    );
    expect(runEvents.length).toBeGreaterThan(1);

    const observations = vi.spyOn(stack.collab, 'runObservations');
    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next();
    socket.send(
      command(
        'cmd-replay-cache',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId }
      )
    );
    const frames = await socket.until((frame) => frame['correlationId'] === 'cmd-replay-cache');
    expect(frames.filter((frame) => frame['runId'] === submitted.run.id)).toHaveLength(
      runEvents.length
    );
    expect(observations).toHaveBeenCalledTimes(1);

    await stack.collab.command(submitted.run.id, 'continue');
    const live = await socket.until((frame) => frame['type'] === 'run.continued');
    expect((live.at(-1)!['payload'] as { run: { status: string } }).run.status).toBe('running');
    expect(observations).toHaveBeenCalledTimes(2);
    socket.close();
  });

  it('answers message.send on a waiting_input run with an input receipt', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);
    const submitted = await stack.collab.submitRun({
      collaborationId,
      requestKey: 'ws-input-001',
      prompt: 'needs details'
    });
    if (submitted.outcome !== 'created') throw new Error('expected created');
    const asked = await stack.collab.askInput(submitted.run.id, 'which database?');
    if (asked.outcome !== 'accepted') throw new Error('expected accepted');

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send(
      command(
        'cmd-msg-1',
        'message.send',
        {
          input: { text: 'use postgres' },
          requestKey: 'ws-input-001-msg'
        },
        { collaborationId }
      )
    );
    const receipt = (await socket.until((frame) => frame['correlationId'] === 'cmd-msg-1')).at(-1)!;
    expect(receipt['kind']).toBe('ack');
    const payload = receipt['payload'] as Record<string, unknown>;
    // The legacy client's CollaborationInputReceipt contract, field for field.
    expect(payload).toMatchObject({
      accepted: true,
      created: true,
      collaborationId,
      requestedMode: 'queue',
      delivery: 'next_turn',
      status: 'applied',
      sourceRunId: submitted.run.id
    });
    expect(String(payload['inputId'])).toBeTruthy();
    expect(String(payload['messageId'])).toBeTruthy();
    socket.send(
      command(
        'cmd-msg-1',
        'message.send',
        { input: { text: 'use postgres' }, requestKey: 'ws-input-001-msg' },
        { collaborationId }
      )
    );
    const replay = (await socket.until((frame) => frame['correlationId'] === 'cmd-msg-1')).at(-1)!;
    expect(replay['kind']).toBe('ack');
    expect(replay['payload']).toEqual(payload);
    socket.close();
  });

  it('keeps per-collaboration cursors unmixed on one shared connection', async () => {
    const stack = await makeStack();
    const first = await makeCollaboration(stack.collab);
    const second = await makeCollaboration(stack.collab);

    const socket = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await socket.next(); // connection.ready
    socket.send(
      command(
        'cmd-sub-a',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId: first }
      )
    );
    await socket.until(
      (frame) => frame['correlationId'] === 'cmd-sub-a' && frame['kind'] === 'ack'
    );
    socket.send(
      command(
        'cmd-sub-b',
        'collaboration.subscribe',
        { afterSequence: 0 },
        { collaborationId: second }
      )
    );
    await socket.until(
      (frame) => frame['correlationId'] === 'cmd-sub-b' && frame['kind'] === 'ack'
    );

    await stack.collab.postMessage({
      collaborationId: second,
      type: 'text',
      authorType: 'human',
      authorId: 'user-1',
      content: 'to second'
    });
    await stack.collab.postMessage({
      collaborationId: first,
      type: 'text',
      authorType: 'human',
      authorId: 'user-1',
      content: 'to first'
    });

    const live = await socket.until(
      (frame) => frame['type'] === 'message.posted' && frame['collaborationId'] === first
    );
    const byCollab = new Map<string, number[]>();
    for (const frame of live) {
      if (frame['kind'] !== 'event' || typeof frame['sequence'] !== 'number') continue;
      const id = String(frame['collaborationId']);
      byCollab.set(id, [...(byCollab.get(id) ?? []), frame['sequence'] as number]);
    }
    // Each stream keeps its own durable sequence: both collaborations start
    // their message.posted at seq 3, and neither borrows the other's cursor.
    expect(byCollab.get(first)?.at(-1)).toBe(3);
    expect(byCollab.get(second)?.at(-1)).toBe(3);
    const secondFrames = live.filter((frame) => frame['collaborationId'] === second);
    expect(secondFrames.some((frame) => frame['type'] === 'message.posted')).toBe(true);
    socket.close();
  });

  it('dedupes a run.start resent after reconnect by request key', async () => {
    const stack = await makeStack();
    const collaborationId = await makeCollaboration(stack.collab);

    const first = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await first.next(); // connection.ready
    first.send(
      command(
        'cmd-start-1',
        'run.start',
        { input: { text: 'resend me' }, requestKey: 'ws-resend-001' },
        { collaborationId }
      )
    );
    const firstAck = (
      await first.until(
        (frame) => frame['correlationId'] === 'cmd-start-1' && frame['kind'] === 'ack'
      )
    ).at(-1)!;
    const firstRunId = String((firstAck['payload'] as Record<string, unknown>)['runId']);
    first.close();

    // The legacy client resends unacked commands after a reconnect — same
    // command id on a fresh connection. The durable request key, not the
    // per-connection id window, is what stops a second execution.
    const second = await TestSocket.connect(stack.url(RUNTIME_PATH), RUNTIME_PROTOCOL);
    await second.next(); // connection.ready
    second.send(
      command(
        'cmd-start-1',
        'run.start',
        { input: { text: 'resend me' }, requestKey: 'ws-resend-001' },
        { collaborationId }
      )
    );
    const secondAck = (
      await second.until(
        (frame) => frame['correlationId'] === 'cmd-start-1' && frame['kind'] === 'ack'
      )
    ).at(-1)!;
    expect((secondAck['payload'] as Record<string, unknown>)['runId']).toBe(firstRunId);
    const runs = await stack.collab.listOuterRuns(collaborationId, 10);
    expect(runs.filter((run) => run.requestKey === 'ws-resend-001')).toHaveLength(1);
    second.close();
  });
});
