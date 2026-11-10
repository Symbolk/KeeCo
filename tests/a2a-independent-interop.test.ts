import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AgentCard, Role, TaskState } from '@a2a-js/sdk';
import type { Task } from '@a2a-js/sdk';
import { ClientFactory, JsonRpcTransportFactory } from '@a2a-js/sdk/client';
import {
  AgentRunService,
  InMemoryRunStore,
  LocalTrustedTarget,
  ScriptedModelAdapter,
  builtinTestCapabilities
} from '@keeco/agent-runtime';
import {
  A2AInboundService,
  A2AOutboundService,
  InMemoryA2AProtocolStore,
  createA2AHttpHandler,
  sessionExecutionPrincipalOf,
  type A2AAuthorizationPort,
  type A2ATransportPrincipal
} from '@keeco/protocol-a2a';
// The peer fixture is deliberately plain JavaScript (zero build step, zero
// KeeCo imports — that independence is its evidentiary value), so the
// module has no type declarations to import. The expected TS7016 is absorbed
// HERE, once, and the export is immediately given a precise local contract
// (below) so the rest of this file is fully typed.
// @ts-expect-error untyped plain-JS fixture by design
import { startIndependentPeer as startIndependentPeerUntyped } from './fixtures/protocols/a2a/peer-server.mjs';

interface IndependentPeerOptions {
  /** Enforce this exact Authorization header (null/omitted = open peer). */
  readonly bearer?: string | null;
  /**
   * 'instant' completes every task immediately; 'two-phase' leaves the FIRST
   * message's task WORKING (a real cancel/continuation target).
   */
  readonly mode?: 'instant' | 'two-phase';
}

interface IndependentPeer {
  readonly url: string;
  readonly cardJson: object;
  /** The observed-wire log the assertions pin (methods, auth, messages). */
  readonly seen: {
    readonly methods: readonly string[];
    readonly auth: readonly (string | null)[];
    readonly messages: readonly string[];
  };
  close(): Promise<void>;
}

/** Typed facade over the untyped fixture export (see the import above). */
function startIndependentPeer(options?: IndependentPeerOptions): Promise<IndependentPeer> {
  return startIndependentPeerUntyped(options) as Promise<IndependentPeer>;
}

/**
 * P25b round-3 independent-peer interop (task item 3). The peer on the other
 * side is tests/fixtures/protocols/a2a/peer-server.mjs — an official
 * @a2a-js/sdk@1.2.0 server sample assembled WITHOUT any KeeCo code, so
 * every green assertion here is evidence about the A2A 1.0 wire, not about
 * shared local helpers. Two directions, both over real HTTP:
 *
 *  - OUTBOUND: my A2AOutboundService → the independent peer (blocking send,
 *    streaming send, GetTask read, CancelTask on a live WORKING task, with
 *    the peer enforcing a bearer credential on its side);
 *  - INBOUND: the official client (built from the card MY endpoint
 *    projects) → my HTTP bridge → the real run ledger.
 *
 * The PascalCase wire method names the peer observed are asserted literally —
 * they are the recorded interop facts (README.md in the fixture directory).
 */

const ALICE: A2ATransportPrincipal = {
  kind: 'user',
  id: 'user-alice',
  tenantId: 'tenant-a',
  workspaceId: 'ws-1',
  authenticatedBy: 'http-session'
};

const authorization: A2AAuthorizationPort = {
  async authenticate({ headers }) {
    const raw = headers['authorization'];
    const header = Array.isArray(raw) ? raw[0] : raw;
    return header === 'Bearer alice' ? ALICE : null;
  },
  async authorize(principal, operation) {
    if (principal.tenantId !== ALICE.tenantId)
      return { allowed: false, code: 'scope', message: '' };
    if (
      'owner' in operation &&
      (operation.owner.kind !== principal.kind || operation.owner.id !== principal.id)
    ) {
      return { allowed: false, code: 'not-task-owner', message: 'task belongs to another subject' };
    }
    return { allowed: true };
  },
  executionPrincipalOf: sessionExecutionPrincipalOf
};

const openServers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    openServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections?.();
          server.close(() => resolve());
        })
    )
  );
});

// ---- MY inbound endpoint (inbound leg target) --------------------------------

const ECHO_AGENT = {
  agentKey: 'echo',
  name: 'Independent Interop Echo',
  description: 'Independent-peer interop verification agent',
  version: '1.0.0',
  skills: [{ id: 'echo', name: 'Echo', description: 'Echo', tags: ['test'] }],
  defaultInputModes: ['text/plain'],
  defaultOutputModes: ['text/plain'],
  tools: ['test.echo'],
  agent: null
};

async function startMyServer(): Promise<{
  readonly base: string;
  readonly runStore: InMemoryRunStore;
  readonly protocolStore: InMemoryA2AProtocolStore;
  close(): Promise<void>;
}> {
  let bridge:
    | ((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void)
    | null = null;
  const server = createServer((req, res) => {
    if (bridge) bridge(req, res);
    else {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end('{"jsonrpc":"2.0","id":null,"error":{"code":-32053,"message":"starting"}}');
    }
  });
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a2a`;
  const runStore = new InMemoryRunStore();
  const runService = new AgentRunService({
    store: runStore,
    targets: [
      new LocalTrustedTarget(
        new ScriptedModelAdapter([{ content: 'independent-interop-reply', toolCalls: [] }]),
        builtinTestCapabilities()
      )
    ],
    authority: 'a2a-independent-interop-test',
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
      kickExecution: () => void runService.drain(50)
    }
  });
  await inbound.start();
  bridge = createA2AHttpHandler({ inbound, authorization });
  return {
    base,
    runStore,
    protocolStore,
    async close() {
      await inbound.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}

// ---- outbound leg against the INDEPENDENT peer --------------------------------

const PEER_BEARER = 'Bearer independent-peer-secret-1';

async function startOutboundTo(peer: {
  readonly url: string;
  readonly cardJson: unknown;
}): Promise<A2AOutboundService> {
  return new A2AOutboundService({
    peers: {
      async getPeer(peerId) {
        return peerId === 'independent-1'
          ? {
              peerId: 'independent-1',
              cardJson: peer.cardJson,
              baseUrl: peer.url,
              credentialRef: 'independent-peer-credential-ref'
            }
          : null;
      }
    },
    credentials: {
      async resolveHeaders() {
        return { authorization: PEER_BEARER };
      }
    },
    authorization,
    protocolStore: new InMemoryA2AProtocolStore(),
    config: { requestTimeoutMs: 10_000, verifyListPageSize: 50 }
  });
}

describe('P25b round-3: MY outbound → INDEPENDENT official-SDK peer (real HTTP)', () => {
  it('blocking send → GetTask read → CancelTask on a live task, all against the standalone sample', async () => {
    // two-phase: the peer's FIRST message leaves the task WORKING — a real
    // cancel target (instant tasks complete before CancelTask can matter).
    const peer = await startIndependentPeer({ mode: 'two-phase', bearer: PEER_BEARER });
    const outbound = await startOutboundTo(peer);
    try {
      const sent = await outbound.send({
        peerId: 'independent-1',
        principal: ALICE,
        messageId: 'indep-out-1',
        text: 'independent peer, real wire',
        returnImmediately: true
      });
      expect(sent.outcome).toBe('task');
      if (sent.outcome !== 'task') throw new Error('unreachable');
      expect(sent.snapshot.state).toBe('TASK_STATE_WORKING'); // two-phase fact

      // Remote read through the official client surface.
      const read = await outbound.getTask(ALICE, 'independent-1', sent.snapshot.taskId);
      expect(read.taskId).toBe(sent.snapshot.taskId);
      expect(read.state).toBe('TASK_STATE_WORKING');

      // Cancel the LIVE task: the independent peer's handler observes
      // CancelTask and marks it CANCELED (SDK semantics, not ours).
      const cancel = await outbound.cancelTask(ALICE, 'independent-1', sent.snapshot.taskId);
      expect(cancel.outcome).toBe('observed');
      expect(cancel.snapshot?.state).toBe('TASK_STATE_CANCELED');

      // The recorded wire methods are the A2A 1.0 PascalCase names — the
      // interop fact this fixture exists to pin (README.md in the fixture).
      expect(peer.seen.methods).toEqual(['SendMessage', 'GetTask', 'CancelTask']);
      // Mutual credential enforcement: every wire request carried the peer
      // credential, and the peer saw exactly these authorizations.
      expect(peer.seen.auth.every((value) => value === PEER_BEARER)).toBe(true);
      expect(peer.seen.auth).toHaveLength(3);
    } finally {
      await outbound.close();
      await peer.close();
    }
  });

  it('streaming send follows the peer SSE stream to terminal and records SendStreamingMessage', async () => {
    const peer = await startIndependentPeer({ mode: 'instant', bearer: PEER_BEARER });
    const outbound = await startOutboundTo(peer);
    try {
      const stream = outbound.sendMessageStream({
        peerId: 'independent-1',
        principal: ALICE,
        messageId: 'indep-stream-1',
        text: 'streamed to the independent peer'
      });
      const frames: number[] = [];
      let step = await stream.next();
      while (!step.done) {
        const payload = step.value.payload;
        if (payload?.$case === 'task') frames.push(Number(payload.value.status?.state));
        if (payload?.$case === 'statusUpdate') frames.push(Number(payload.value.status?.state));
        step = await stream.next();
      }
      // The generator's return value settles the intent (observed/terminal).
      expect(['observed', 'replay']).toContain(step.value.outcome);
      // The peer executed exactly one message and the stream observed the
      // working → completed transitions from an INDEPENDENT implementation.
      expect(peer.seen.messages).toEqual(['indep-stream-1']);
      expect(frames).toContain(TaskState.TASK_STATE_WORKING);
      expect(frames).toContain(TaskState.TASK_STATE_COMPLETED);
      expect(peer.seen.methods).toEqual(['SendStreamingMessage']);
    } finally {
      await outbound.close();
      await peer.close();
    }
  });
});

describe('P25b round-3: official client → MY endpoint (inbound leg, real HTTP)', () => {
  it('the official client drives my bridge end-to-end and the run lands in my ledger', async () => {
    const mine = await startMyServer();
    try {
      const cardRes = await fetch(`${mine.base}/echo/card.json`, {
        headers: { authorization: 'Bearer alice' }
      });
      expect(cardRes.status).toBe(200);
      const factory = new ClientFactory({ transports: [new JsonRpcTransportFactory()] });
      const client = await factory.createFromAgentCard(AgentCard.fromJSON(await cardRes.json()));
      const task = (await client.sendMessage(
        {
          tenant: '',
          message: {
            messageId: 'indep-in-1',
            contextId: '',
            taskId: '',
            role: Role.ROLE_USER,
            parts: [
              {
                content: { $case: 'text' as const, value: 'call me back' },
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
        { serviceParameters: { authorization: 'Bearer alice' } }
      )) as Task;
      expect(task.status?.state).toBe(TaskState.TASK_STATE_COMPLETED);

      // The independent caller's message really ran on MY ledger.
      const runs = await mine.runStore.listRuns(
        { tenantId: 'tenant-a', workspaceId: 'ws-1' },
        { limit: 10 }
      );
      expect(runs).toHaveLength(1);
      expect(runs[0]?.status).toBe('succeeded');
      const binding = await mine.protocolStore.getTaskBinding(task.id);
      expect(binding?.ownerSubjectId).toBe('user-alice');
      expect(binding?.ownerSubjectKind).toBe('user');

      // GetTask through the same official client.
      const got = await client.getTask(
        { tenant: '', id: task.id },
        { serviceParameters: { authorization: 'Bearer alice' } }
      );
      expect(got.status?.state).toBe(TaskState.TASK_STATE_COMPLETED);
    } finally {
      await mine.close();
    }
  });
});
