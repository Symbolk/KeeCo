import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { newEntityId } from '@keeco/ids';
import {
  Ai4sHttpClient,
  Ai4sConnection,
  type Ai4sConnectionConfig
} from '@keeco/plugins/builtin/external-agents';

/**
 * AI4S HTTP/A2A wire contract protocol tests. The stub implements the frozen
 * 2026-11-03 contract over REAL local node:http. This is a protocol/transport
 * test (a deterministic algorithm stub), NOT a model mock and NOT a claim of
 * real interop with the Python services.
 */

const ACCOUNT = '0190c2e4-7e1a-700a-8b3c-1a2b3c4d5e6f';
const SESSION = '0190c2e4-7e1a-700a-9b3c-1a2b3c4d5e70';
const RUN = '0190c2e4-7e1a-700a-ab3c-1a2b3c4d5e80';

type TaskState = {
  taskId: string;
  status: 'working' | 'completed' | 'failed' | 'canceled';
  polls: number;
  text: string;
};

class StubPeer {
  readonly tasks = new Map<string, TaskState>();
  readonly receivedAuth: string[] = [];
  canceled = 0;
  private taskSeq = 0;
  constructor(private readonly mode: 'good' | 'bad-card' = 'good') {}

  handler = (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => {
    void (async () => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url === '/a2a/agent-card.json') {
          if (this.mode === 'bad-card') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ protocolBinding: 'JSONRPC-WRONG', skills: [] }));
            return;
          }
          const port = (this.server.address() as AddressInfo).port;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({
            protocolVersion: '1.0',
            protocolBinding: 'JSONRPC',
            name: 'stub-algorithm',
            description: 'deterministic stub',
            skills: [{ id: 'run', name: 'run', description: 'algo' }],
            url: `http://127.0.0.1:${port}/a2a/v1`,
            defaultInputModes: ['text'],
            defaultOutputModes: ['text']
          }));
          return;
        }
        if (req.url === '/a2a/v1') {
          const auth = req.headers.authorization;
          if (auth) this.receivedAuth.push(auth);
          let body: { id?: number; method?: string; params?: Record<string, unknown> };
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            res.writeHead(400); res.end(); return;
          }
          const reply = (result: unknown) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 0, result }));
          };
          if (body.method === 'SendMessage') {
            const messageId = String(body.params?.messageId ?? '');
            const text = String(body.params?.text ?? '');
            let task = this.tasks.get(messageId);
            if (!task) {
              task = {
                taskId: `task-${++this.taskSeq}`,
                status: 'working',
                polls: 0,
                text: `algo-output:${text}`
              };
              this.tasks.set(messageId, task);
            }
            reply({ taskId: task.taskId, status: task.status });
            return;
          }
          if (body.method === 'GetTask') {
            const taskId = String(body.params?.taskId ?? '');
            const task = [...this.tasks.values()].find((t) => t.taskId === taskId);
            if (!task) {
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 0, error: { code: -32004 } }));
              return;
            }
            task.polls += 1;
            // First poll stays working; the second poll completes.
            if (task.status === 'working' && task.polls >= 2) task.status = 'completed';
            reply({
              taskId: task.taskId,
              status: task.status,
              message: {
                role: 'agent',
                parts: task.status === 'completed' ? [{ kind: 'text', text: task.text }] : []
              }
            });
            return;
          }
          if (body.method === 'CancelTask') {
            this.canceled += 1;
            const taskId = String(body.params?.taskId ?? '');
            const task = [...this.tasks.values()].find((t) => t.taskId === taskId);
            if (task) task.status = 'canceled';
            reply({ taskId, status: 'canceled' });
            return;
          }
          if (body.method === 'ListTasks') {
            reply({ tasks: [] });
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id ?? 0, error: { code: -32602 } }));
        }
      });
    })();
  };
  server!: Server;
}

class FakeStore {
  calls = new Map<string, Record<string, unknown>>();
  forProvider() {
    return {
      coordinate: async (_key: string, work: () => Promise<unknown>) => work(),
      find: async (runId: string, callId: string) => this.calls.get(`${runId}:${callId}`),
      uncertain: async () => [],
      insert: async (call: Record<string, unknown>) => {
        this.calls.set(`${call.runId as string}:${call.callId as string}`, call);
      },
      update: async (id: string, patch: Record<string, unknown>) => {
        for (const call of this.calls.values()) {
          if (call.id === id) Object.assign(call, patch);
        }
      }
    };
  }
}

function configFor(baseUrl: string, timeoutMs = 30_000, token?: string): Ai4sConnectionConfig {
  return {
    provider: 'ai4s-laser-health-monitor',
    baseUrl,
    timeoutMs,
    modelSource: 'external-private',
    ...(token ? { tokenRef: token } : {})
  };
}

describe('AI4S A2A protocol contract', () => {
  let peer: StubPeer;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    peer = new StubPeer('good');
    server = createServer(peer.handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    peer.server = server;
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('accepts a valid agent card and rejects a malformed one', async () => {
    const good = new Ai4sHttpClient(configFor(base));
    const card = await good.fetchCard();
    expect(card.protocolBinding).toBe('JSONRPC');

    const badPeer = new StubPeer('bad-card');
    const badServer = createServer(badPeer.handler);
    await new Promise<void>((r) => badServer.listen(0, '127.0.0.1', r));
    badPeer.server = badServer;
    const badBase = `http://127.0.0.1:${(badServer.address() as AddressInfo).port}`;
    await expect(new Ai4sHttpClient(configFor(badBase)).fetchCard()).rejects.toThrow(
      /external_agent_card_/
    );
    await new Promise<void>((r) => badServer.close(() => r()));
  });

  it('omits Authorization when no token is configured and sends Bearer when configured', async () => {
    const noToken = new Ai4sHttpClient(configFor(base, 30_000, undefined));
    await noToken.fetchCard();
    expect(peer.receivedAuth).toEqual([]);
    const withToken = new Ai4sHttpClient(configFor(base, 30_000, 'secret-token'));
    await withToken.rpc('ListTasks', {}, new AbortController().signal);
    expect(peer.receivedAuth[peer.receivedAuth.length - 1]).toBe('Bearer secret-token');
  });

  it('runs SendMessage -> working -> completed and is idempotent per messageId', async () => {
    const store = new FakeStore();
    const conn = new Ai4sConnection(configFor(base), store as never);
    const invoke = () =>
      conn.run({
        ownerId: ACCOUNT,
        sessionId: SESSION,
        runId: RUN,
        callId: newEntityId(),
        executionScope: { tenantId: 't', workspaceId: 'w' },
        prompt: '{"task": "monitor"}',
        signal: new AbortController().signal,
        authorize: async () => {}
      });
    const first = await invoke();
    expect(first.state).toBe('completed');
    expect(first.output).toContain('algo-output');
    const priorTaskId = [...peer.tasks.values()].pop()!.taskId;

    // Idempotent: a second run with the SAME callId returns the stored result
    // without a new task being created on the peer.
    const callId = [...store.calls.values()][0].callId as string;
    const beforeCount = peer.tasks.size;
    const second = await conn.run({
      ownerId: ACCOUNT,
      sessionId: SESSION,
      runId: RUN,
      callId,
      executionScope: { tenantId: 't', workspaceId: 'w' },
      prompt: '{"task": "monitor"}',
      signal: new AbortController().signal,
      authorize: async () => {}
    });
    expect(second.duplicate).toBe(true);
    expect(peer.tasks.size).toBe(beforeCount);
    expect(priorTaskId).toBeTruthy();
    await conn.close();
  });

  it('surfaces a status probe shape without starting a task', async () => {
    const store = new FakeStore();
    const conn = new Ai4sConnection(configFor(base), store as never);
    const status = await conn.status(ACCOUNT);
    expect(status.available).toBe(true);
    expect(status.provider).toBe('ai4s-laser-health-monitor');
    expect(status.protocol).toBe('a2a-1.0');
    expect(status.control).toBe('http-a2a-client-no-spawn');
    await conn.close();
  });

  it('reconcile reports unknown without resending', async () => {
    const store = new FakeStore();
    const conn = new Ai4sConnection(configFor(base), store as never);
    const result = await conn.reconcile({
      ownerId: ACCOUNT,
      sessionId: SESSION,
      runId: RUN,
      callId: newEntityId(),
      executionScope: { tenantId: 't', workspaceId: 'w' },
      signal: new AbortController().signal,
      authorize: async () => {}
    });
    expect(result.retried).toBe(false);
    expect(result.unknown).toBe(0);
    await conn.close();
  });

  it('aborts on timeout and best-effort cancels the peer task', async () => {
    // A peer that never completes: keep the task in 'working' forever.
    // We simulate by using the good peer but with a timeout shorter than the
    // two-poll completion cycle (poll interval 2.5s).
    const store = new FakeStore();
    const conn = new Ai4sConnection(configFor(base, 1000), store as never);
    await expect(
      conn.run({
        ownerId: ACCOUNT,
        sessionId: SESSION,
        runId: RUN,
        callId: newEntityId(),
        executionScope: { tenantId: 't', workspaceId: 'w' },
        prompt: 'slow',
        signal: new AbortController().signal,
        authorize: async () => {}
      })
    ).rejects.toThrow(/external_agent_outcome_unknown/);
    // A CancelTask must have been attempted after abort.
    expect(peer.canceled).toBeGreaterThanOrEqual(1);
    await conn.close();
  });
});
