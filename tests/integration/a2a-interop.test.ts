import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AgentCard, Role, TaskState } from '@a2a-js/sdk';
import type { Task } from '@a2a-js/sdk';
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import {
  DefaultRequestHandler,
  InMemoryTaskStore,
  JsonRpcTransportHandler,
  ServerCallContext,
  type AgentExecutor
} from '@a2a-js/sdk/server';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  ScriptedModelAdapter,
  builtinTestCapabilities,
  type ModelClient
} from '@keeco/agent-runtime';
import {
  A2AInboundService,
  A2AOutboundService,
  InMemoryA2AProtocolStore,
  createA2AHttpHandler,
  sessionExecutionPrincipalOf,
  type A2AApprovedPeer,
  type A2AAuthorizationPort,
  type A2ATransportPrincipal
} from '@keeco/protocol-a2a';

/**
 * P25b bidirectional INTEROP over real local HTTP only:
 *
 *  Leg A — official @a2a-js/sdk@1.2.0 client → MY HTTP endpoint → REAL
 *          AgentRunService + InMemoryRunStore (deterministic test doubles).
 *  Leg B — MY outbound service → an EXCLUSIVE official SDK peer
 *          (DefaultRequestHandler + InMemoryTaskStore + deterministic
 *          executor on node:http).
 *  Leg C — self-interop: MY outbound → MY inbound. The card projected by
 *          this adapter is captured at "approval time" and consumed by the
 *          official ClientFactory inside the outbound service; credentials
 *          travel as sealed refs resolved to headers by the port.
 *
 * No shared databases, no providers, no real credentials. Every model is a
 * labeled deterministic double (ScriptedModelAdapter / timed echo).
 */

const ALICE: A2ATransportPrincipal = {
  kind: 'user',
  id: 'user-alice',
  tenantId: 'tenant-a',
  workspaceId: 'ws-1',
  authenticatedBy: 'http-session'
};
const INTEROP_REMOTE: A2ATransportPrincipal = {
  kind: 'user',
  id: 'user-interop',
  tenantId: 'tenant-a',
  workspaceId: 'ws-1',
  authenticatedBy: 'http-session'
};

/** Deterministic timed model — real timer, no provider, clearly labeled. */
function timedEchoModel(ms: number, content: string): ModelClient {
  return {
    id: `timed-echo-test-model(${ms}ms)`,
    async generate() {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return { content, toolCalls: [] };
    }
  };
}

const authorization: A2AAuthorizationPort = {
  async authenticate({ headers }) {
    const raw = headers['authorization'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    if (header === 'Bearer alice') return ALICE;
    if (header === 'Bearer interop-token') return INTEROP_REMOTE;
    return null;
  },
  async authorize(_principal, operation) {
    if (
      'owner' in operation &&
      (operation.owner.kind !== _principal.kind || operation.owner.id !== _principal.id)
    ) {
      return { allowed: false, code: 'not-task-owner', message: 'task belongs to another subject' };
    }
    return { allowed: true };
  },
  executionPrincipalOf: sessionExecutionPrincipalOf
};

const openServers: Server[] = [];

function listen(
  handler: (
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse
  ) => void
): Promise<{ readonly url: string; readonly server: Server }> {
  const server = createServer(handler);
  openServers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        server
      });
    });
  });
}

afterEach(async () => {
  await Promise.all(
    openServers
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve())))
  );
});

// ---- MY inbound endpoint (Leg A target, Leg C peer) ---------------------------

const ECHO_AGENT = {
  agentKey: 'echo',
  name: 'Interop Echo',
  description: 'Interop verification agent',
  version: '1.0.0',
  skills: [{ id: 'echo', name: 'Echo', description: 'Echo', tags: ['test'] }],
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  tools: ['test.echo'],
  agent: null
};

interface MyServer {
  readonly base: string;
  readonly runService: AgentRunService;
  readonly runStore: InMemoryRunStore;
  readonly protocolStore: InMemoryA2AProtocolStore;
  readonly inbound: A2AInboundService;
  close(): Promise<void>;
}

async function startMyServer(options: { model?: ModelClient; kick?: boolean }): Promise<MyServer> {
  let bridge:
    | ((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void)
    | null = null;
  const { url, server } = await listen((req, res) => {
    if (bridge) bridge(req, res);
    else {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end('{"jsonrpc":"2.0","id":null,"error":{"code":-32053,"message":"starting"}}');
    }
  });
  const base = `${url}/a2a`;
  const runStore = new InMemoryRunStore();
  const runService = new AgentRunService({
    store: runStore,
    targets: [
      new LocalTrustedTarget(
        options.model ??
          new ScriptedModelAdapter([{ content: 'interop-echo-reply', toolCalls: [] }]),
        builtinTestCapabilities()
      )
    ],
    authority: 'a2a-interop-test',
    scope: { tenantId: 'tenant-a', workspaceId: 'ws-1' },
    workerId: 'w1',
    leaseTtlMs: 60_000
  });
  const protocolStore = new InMemoryA2AProtocolStore();
  const inbound = new A2AInboundService({
    agents: {
      async listPublishedAgents() {
        return [ECHO_AGENT];
      }
    },
    authorization,
    runService,
    runStore,
    protocolStore,
    config: {
      baseUrl: base,
      blockingWaitMs: 5_000,
      pollIntervalMs: 10,
      ...(options.kick === false ? {} : { kickExecution: () => void runService.drain(50) })
    }
  });
  await inbound.start();
  bridge = createA2AHttpHandler({ inbound, authorization });
  return {
    base,
    runService,
    runStore,
    protocolStore,
    inbound,
    async close() {
      await inbound.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}

// ---- official SDK peer (Leg B) -------------------------------------------------

interface SdkPeer {
  readonly url: string;
  readonly sendMessageCount: { value: number };
}

/** Exclusive official SDK peer; deterministic executor completes instantly. */
async function startSdkPeer(): Promise<SdkPeer> {
  const { url, server } = await listen(() => undefined);
  const card = {
    name: 'SDK Peer',
    description: 'Official SDK peer for interop',
    version: '1.0.0',
    provider: undefined,
    supportedInterfaces: [
      { url: `${url}/jsonrpc`, protocolBinding: 'JSONRPC', tenant: '', protocolVersion: '1.0' }
    ],
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extendedAgentCard: false,
      extensions: []
    },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain'],
    skills: [],
    signatures: []
  };
  const sendMessageCount = { value: 0 };
  const executor: AgentExecutor = {
    async execute(requestContext, bus) {
      sendMessageCount.value += 1;
      const { taskId, contextId, userMessage } = requestContext;
      const timestamp = new Date().toISOString();
      bus.publish({
        kind: 'task',
        data: {
          id: taskId,
          contextId,
          status: { state: TaskState.TASK_STATE_WORKING, message: undefined, timestamp },
          artifacts: [],
          metadata: {},
          history: [userMessage]
        }
      });
      bus.publish({
        kind: 'statusUpdate',
        data: {
          taskId,
          contextId,
          status: {
            state: TaskState.TASK_STATE_COMPLETED,
            message: {
              messageId: `sdkpeer_${taskId}`,
              contextId,
              taskId,
              role: Role.ROLE_AGENT,
              parts: [
                {
                  content: { $case: 'text' as const, value: 'sdk peer finished' },
                  metadata: undefined,
                  filename: '',
                  mediaType: ''
                }
              ],
              metadata: {},
              extensions: [],
              referenceTaskIds: []
            },
            timestamp
          },
          metadata: undefined
        }
      });
      bus.finished();
    },
    // SDK 1.2.0 executor contract: cancelTask(taskId, bus). This executor
    // completes instantly; cancelling it is a no-op.
    cancelTask: async () => {}
  };
  const transport = new JsonRpcTransportHandler(
    new DefaultRequestHandler(AgentCard.fromJSON(card), new InMemoryTaskStore(), executor)
  );
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const reply = await transport.handle(
        Buffer.concat(chunks).toString('utf8'),
        new ServerCallContext({ state: new Map() })
      );
      if (reply && typeof (reply as { next?: unknown })['next'] === 'function') {
        res.writeHead(500).end('streaming not expected on this peer');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(reply));
    })().catch((error) => {
      res.writeHead(500).end(String(error));
    });
  });
  return { url, sendMessageCount };
}

// ---- my outbound service --------------------------------------------------------

interface OutboundBundle {
  readonly outbound: A2AOutboundService;
  readonly protocolStore: InMemoryA2AProtocolStore;
  readonly wireRequests: { value: number };
  close(): Promise<void>;
}

async function startOutbound(peer: {
  url: string;
  cardJson: unknown;
  credentialRef: string | null;
}): Promise<OutboundBundle> {
  const protocolStore = new InMemoryA2AProtocolStore();
  const approved: A2AApprovedPeer = {
    peerId: 'peer-1',
    cardJson: peer.cardJson,
    baseUrl: peer.url,
    credentialRef: peer.credentialRef
  };
  const wireRequests = { value: 0 };
  const countingFetch: typeof fetch = (input, init) => {
    wireRequests.value += 1;
    return fetch(input, init);
  };
  const outbound = new A2AOutboundService({
    peers: {
      async getPeer(peerId) {
        return peerId === approved.peerId ? approved : null;
      }
    },
    credentials: {
      async resolveHeaders(request) {
        if (request.credentialRef !== 'sealed-interop-credential')
          throw new Error('unknown credential ref');
        return { authorization: 'Bearer interop-token' };
      }
    },
    authorization,
    protocolStore,
    config: { requestTimeoutMs: 8_000, verifyListPageSize: 50, fetchImpl: countingFetch }
  });
  return {
    outbound,
    protocolStore,
    wireRequests,
    async close() {
      await outbound.close();
    }
  };
}

describe('P25b interop Leg A: official SDK client → MY endpoint → real run ledger', () => {
  it('card fetch + blocking send + GetTask all work end-to-end against the real service', async () => {
    const server = await startMyServer({});
    try {
      const cardRes = await fetch(`${server.base}/echo/card.json`, {
        headers: { authorization: 'Bearer alice' }
      });
      expect(cardRes.status).toBe(200);
      const card = AgentCard.fromJSON(await cardRes.json());
      const client = await new ClientFactory({
        transports: [new JsonRpcTransportFactory()]
      }).createFromAgentCard(card);
      const serviceParameters = { authorization: 'Bearer alice' };
      const task = (await client.sendMessage(
        {
          tenant: '',
          message: {
            messageId: 'interop-a-1',
            contextId: '',
            taskId: '',
            role: Role.ROLE_USER,
            parts: [
              {
                content: { $case: 'text' as const, value: 'hello interop' },
                metadata: undefined,
                filename: '',
                mediaType: ''
              }
            ],
            metadata: {},
            extensions: [],
            referenceTaskIds: []
          },
          metadata: {},
          configuration: {
            acceptedOutputModes: ['text/plain'],
            taskPushNotificationConfig: undefined,
            returnImmediately: false
          }
        },
        { serviceParameters }
      )) as Task;
      expect(task.status?.state).toBe(TaskState.TASK_STATE_COMPLETED);
      if (task.status?.message?.parts[0]?.content?.$case === 'text') {
        expect(task.status.message.parts[0].content.value).toBe('interop-echo-reply');
      } else {
        throw new Error('expected a text part in the final agent message');
      }
      const fetched = await client.getTask(
        { tenant: '', id: task.id, historyLength: undefined },
        { serviceParameters }
      );
      expect(fetched.status?.state).toBe(TaskState.TASK_STATE_COMPLETED);
      // The ledger really holds exactly one run behind the protocol task.
      const runs = await server.runStore.listRuns(
        { tenantId: 'tenant-a', workspaceId: 'ws-1' },
        { limit: 10 }
      );
      expect(runs).toHaveLength(1);
    } finally {
      await server.close();
    }
  });
});

describe('P25b interop Leg B: MY outbound → exclusive official SDK peer', () => {
  it('send → remote task completes; replay costs no wire; verify settles terminal', async () => {
    const peer = await startSdkPeer();
    const bundle = await startOutbound({
      url: peer.url,
      cardJson: {
        name: 'SDK Peer',
        description: 'card as captured at approval',
        version: '1.0.0',
        supportedInterfaces: [
          {
            url: `${peer.url}/jsonrpc`,
            protocolBinding: 'JSONRPC',
            tenant: '',
            protocolVersion: '1.0'
          }
        ],
        capabilities: {
          streaming: false,
          pushNotifications: false,
          extendedAgentCard: false,
          extensions: []
        },
        securitySchemes: {},
        securityRequirements: [],
        defaultInputModes: ['text/plain'],
        defaultOutputModes: ['text/plain'],
        skills: [],
        signatures: []
      },
      credentialRef: null
    });
    try {
      const sent = await bundle.outbound.send({
        peerId: 'peer-1',
        principal: ALICE,
        messageId: 'interop-b-1',
        text: 'work, peer'
      });
      expect(sent.outcome).toBe('task');
      if (sent.outcome === 'task') expect(sent.snapshot.state).toBe('TASK_STATE_COMPLETED');
      expect(peer.sendMessageCount.value).toBe(1);

      const replay = await bundle.outbound.send({
        peerId: 'peer-1',
        principal: ALICE,
        messageId: 'interop-b-1',
        text: 'work, peer'
      });
      expect(replay.outcome).toBe('replay');
      expect(peer.sendMessageCount.value).toBe(1); // nothing re-sent

      const verified = await bundle.outbound.verify(ALICE, 'peer-1', 'interop-b-1');
      expect(verified.state).toBe('terminal');
      expect(verified.remoteState).toBe('TASK_STATE_COMPLETED');
      expect(verified.sendAttempts).toBe(1);
    } finally {
      await bundle.close();
    }
  });
});

describe('P25b interop Leg C: MY outbound → MY inbound (self-interop)', () => {
  /** Captures MY projected card the way the approval flow would. */
  async function captureMyCard(server: MyServer): Promise<unknown> {
    const res = await fetch(`${server.base}/echo/card.json`, {
      headers: { authorization: 'Bearer interop-token' }
    });
    expect(res.status).toBe(200);
    return res.json();
  }

  it('the card projected by this adapter drives the official ClientFactory against MY endpoint', async () => {
    const server = await startMyServer({});
    const bundle = await startOutbound({
      url: new URL(server.base).origin,
      cardJson: await captureMyCard(server),
      credentialRef: 'sealed-interop-credential'
    });
    try {
      const sent = await bundle.outbound.send({
        peerId: 'peer-1',
        principal: ALICE,
        messageId: 'interop-c-1',
        text: 'cross-adapter hello',
        returnImmediately: false // blocking: wait for the real run to finish
      });
      expect(sent.outcome).toBe('task');
      if (sent.outcome === 'task') expect(sent.snapshot.state).toBe('TASK_STATE_COMPLETED');

      // The SERVER side recorded the remote principal's protocol facts.
      const intents = await server.protocolStore.listInboundIntents({
        peerKey: 'tenant-a/ws-1/user/user-interop',
        limit: 10
      });
      expect(intents).toHaveLength(1);
      expect(intents[0]?.messageId).toBe('interop-c-1');
      const binding = await server.protocolStore.getTaskBinding(intents[0]?.externalTaskId ?? '');
      expect(binding?.runId).toBe(intents[0]?.runId);

      // And the outbound ledger agrees, terminal, exactly one wire send.
      const record = await bundle.protocolStore.getOutboundIntent({
        peerId: 'peer-1',
        messageId: 'interop-c-1',
        scopeKey: 'tenant-a/ws-1/user/user-alice'
      });
      expect(record?.state).toBe('terminal');
      expect(record?.sendAttempts).toBe(1);
      expect(record?.remoteTaskId).toBe(intents[0]?.externalTaskId);
    } finally {
      await bundle.close();
      await server.close();
    }
  });

  it('remote cancel through my adapter cancels the real run (observed, not assumed)', async () => {
    const server = await startMyServer({ model: timedEchoModel(350, 'late interop reply') });
    const bundle = await startOutbound({
      url: new URL(server.base).origin,
      cardJson: await captureMyCard(server),
      credentialRef: 'sealed-interop-credential'
    });
    try {
      const sent = await bundle.outbound.send({
        peerId: 'peer-1',
        principal: ALICE,
        messageId: 'interop-c-2',
        text: 'cancel me across adapters',
        returnImmediately: true
      });
      if (sent.outcome !== 'task') throw new Error(`expected task, got ${sent.outcome}`);
      await new Promise((resolve) => setTimeout(resolve, 50)); // run is mid-flight
      const canceled = await bundle.outbound.cancelTask(ALICE, 'peer-1', sent.snapshot.taskId);
      expect(canceled.outcome).toBe('observed');
      // An in-flight run transitions via 'canceling' → wire WORKING at cancel
      // time; the observed snapshot is whatever the peer honestly answered.
      expect(canceled.snapshot?.state).toBeOneOf(['TASK_STATE_CANCELED', 'TASK_STATE_WORKING']);

      // The real ledger, not just the wire answer: bounded wait for the run to
      // converge to terminal canceled after the in-flight model call unwinds.
      const deadline = Date.now() + 2_000;
      let status = '';
      for (;;) {
        const runs = await server.runStore.listRuns(
          { tenantId: 'tenant-a', workspaceId: 'ws-1' },
          { limit: 10 }
        );
        status = runs[0]?.status ?? '';
        if (status === 'canceled' || Date.now() > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(status).toBe('canceled');
      const record = await bundle.protocolStore.getOutboundIntent({
        peerId: 'peer-1',
        messageId: 'interop-c-2',
        scopeKey: 'tenant-a/ws-1/user/user-alice'
      });
      expect(record?.cancelRequested).toBe(true);
    } finally {
      await bundle.close();
      await server.close();
    }
  });

  it('streaming self-interop: my outbound generator follows my SSE stream to terminal', async () => {
    const server = await startMyServer({});
    const bundle = await startOutbound({
      url: new URL(server.base).origin,
      cardJson: await captureMyCard(server),
      credentialRef: 'sealed-interop-credential'
    });
    try {
      const states: string[] = [];
      const stream = await bundle.outbound.sendMessageStream({
        peerId: 'peer-1',
        principal: ALICE,
        messageId: 'interop-c-3',
        text: 'stream across adapters'
      });
      // Manual pull loop: for-await would discard the generator's return value.
      let pulled = await stream.next();
      while (!pulled.done) {
        const payload = pulled.value.payload;
        if (payload?.$case === 'statusUpdate') {
          states.push(String(payload.value.status?.state));
        }
        if (payload?.$case === 'task') states.push(String(payload.value.status?.state));
        pulled = await stream.next();
      }
      expect(pulled.value.outcome).toBe('observed');
      expect(pulled.value.record.remoteState).toBe('TASK_STATE_COMPLETED');
      expect(states.length).toBeGreaterThan(0);
      expect(states[states.length - 1]).toBe(String(TaskState.TASK_STATE_COMPLETED));
    } finally {
      await bundle.close();
      await server.close();
    }
  });
});
