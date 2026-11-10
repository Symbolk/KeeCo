import { expect, it } from 'vitest';
import { createServer, type Socket } from 'node:net';
import { mkdtemp, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  readCodexDesktopRunning,
  readZCodeRunning
} from '../packages/plugins/src/builtin/external-agents/native-desktop-running.js';
import { NativeRunningAgents } from '../packages/plugins/src/builtin/external-agents/native-running.js';

// Fields consumed by this fixture after dispatching on the message method.
type TestMessage = {
  type: string;
  method: string;
  requestId: string;
  id: string;
  command: string;
  params: { conversationId: string; following: boolean };
  response: { canHandle: boolean };
};

async function fixture(
  framing: 'length' | 'line',
  handler: (message: TestMessage, send: (message: unknown) => void, socket: Socket) => void
) {
  const root = await mkdtemp(join(tmpdir(), 'keeco-status-'));
  const path = join(root, 'status.sock');
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let bytes: Buffer = Buffer.alloc(0);
    const send = (message: unknown) => {
      const body = Buffer.from(JSON.stringify(message));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(body.length);
      const frame =
        framing === 'length'
          ? Buffer.concat([header, body])
          : Buffer.concat([body, Buffer.from('\n')]);
      // Exercise fragmented headers and payloads.
      socket.write(frame.subarray(0, 2));
      socket.write(frame.subarray(2));
    };
    socket.on('data', (chunk) => {
      bytes = Buffer.concat([bytes, chunk]);
      while (bytes.length) {
        const offset = framing === 'length' ? 4 : 0;
        if (offset && bytes.length < 4) return;
        const length = offset ? bytes.readUInt32LE(0) : bytes.indexOf(10);
        if (length < 0 || bytes.length < length + offset) return;
        const row = JSON.parse(bytes.subarray(offset, offset + length).toString());
        bytes = bytes.subarray(offset + length + (offset ? 0 : 1));
        handler(row, send, socket);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(path, resolve));
  await chmod(path, 0o600);
  return {
    root,
    path,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  };
}

it('reads Codex desktop snapshots, excludes waits/unowned/remote, unsubscribes, and never claims work', async () => {
  let state = 'active';
  const messages: TestMessage[] = [];
  const server = await fixture('length', (m, send) => {
    messages.push(m);
    if (m.method === 'initialize') {
      send({
        type: 'response',
        requestId: m.requestId,
        resultType: 'success',
        result: { clientId: 'reader' }
      });
      send({ type: 'client-discovery-request', requestId: 'unrelated' });
    }
    if (m.method === 'thread-owner-discovery')
      send(
        m.params.conversationId === 'unowned'
          ? {
              type: 'response',
              requestId: m.requestId,
              resultType: 'error',
              error: 'no-client-found'
            }
          : {
              type: 'response',
              requestId: m.requestId,
              resultType: 'success',
              handledByClientId: 'owner',
              result: {}
            }
      );
    if (m.method === 'thread-stream-following-changed' && m.params.following) {
      const id = m.params.conversationId;
      const snapshot = (hostId: string, sourceClientId: string) => ({
        type: 'broadcast',
        method: 'thread-stream-state-changed',
        sourceClientId,
        version: 11,
        params: {
          hostId,
          conversationId: id,
          change: {
            type: 'snapshot',
            conversationState: {
              id,
              hostId,
              title: 'Real task',
              cwd: '/tmp/project',
              threadRuntimeStatus: {
                type: id === 'idle' ? 'idle' : state,
                activeFlags: id === 'waiting' ? ['waitingOnApproval'] : []
              }
            }
          }
        }
      });
      send(snapshot('remote', 'owner'));
      send(snapshot('local', 'other-owner'));
      send(snapshot('local', 'owner'));
    }
  });
  try {
    const read = () =>
      readCodexDesktopRunning(
        server.path,
        ['running', 'running', 'waiting', 'idle', 'unowned'],
        AbortSignal.timeout(2000)
      );
    expect(await read()).toEqual([
      { externalRef: 'running', title: 'Real task', projectPath: '/tmp/project' }
    ]);
    state = 'idle';
    expect(await read()).toEqual([]);
    // Let the server drain the final unsubscribe frames before closing the fixture.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(
      messages.filter((m) => m.method === 'thread-stream-following-changed' && !m.params.following)
    ).toHaveLength(6);
    expect(
      messages.some((m) => m.type === 'client-discovery-response' && m.response.canHandle === false)
    ).toBe(true);
    expect(new Set(messages.filter((m) => m.method).map((m) => m.method))).toEqual(
      new Set(['initialize', 'thread-owner-discovery', 'thread-stream-following-changed'])
    );
  } finally {
    await server.close();
  }
});

it.each(['version', 'disconnect', 'timeout', 'oversize'])(
  'rejects Codex %s without returning a partial active count',
  async (mode) => {
    const server = await fixture('length', (m, send, socket) => {
      if (m.method === 'initialize')
        send({
          type: 'response',
          requestId: m.requestId,
          resultType: 'success',
          result: { clientId: 'reader' }
        });
      if (m.method === 'thread-owner-discovery') {
        if (mode === 'disconnect') socket.destroy();
        else if (mode === 'oversize') {
          const header = Buffer.alloc(4);
          header.writeUInt32LE(33 * 1024 * 1024);
          socket.write(header);
        } else if (mode !== 'timeout')
          send({
            type: 'response',
            requestId: m.requestId,
            resultType: 'success',
            handledByClientId: 'owner'
          });
      }
      if (m.method === 'thread-stream-following-changed' && m.params.following)
        send({
          type: 'broadcast',
          method: 'thread-stream-state-changed',
          sourceClientId: 'owner',
          version: 99,
          params: { hostId: 'local', conversationId: 'task' }
        });
    });
    try {
      await expect(
        readCodexDesktopRunning(server.path, ['task'], AbortSignal.timeout(100))
      ).rejects.toThrow();
    } finally {
      await server.close();
    }
  }
);

it('reads ZCode control v1, distinguishes zero from unknown, and rejects stale generations', async () => {
  let tasks: unknown = [{ sessionId: 'task', workspacePath: '/tmp/project' }];
  let version = 1;
  let generation = 1;
  let changing = false;
  const commands: string[] = [];
  const server = await fixture('line', (m, send) => {
    commands.push(m.command);
    const result =
      m.command === 'ping'
        ? { protocolVersion: version }
        : m.command === 'running-tasks'
          ? tasks
          : {
              protocolVersion: 1,
              state: 'ready',
              generation: changing ? generation++ : generation,
              runningTaskCount: Array.isArray(tasks) ? tasks.length : 0
            };
    send({ id: m.id, ok: true, result });
  });
  try {
    const read = () => readZCodeRunning(server.path, AbortSignal.timeout(2000));
    expect(await read()).toEqual([
      { externalRef: 'task', title: 'project', projectPath: '/tmp/project' }
    ]);
    tasks = [];
    expect(await read()).toEqual([]);
    tasks = null;
    await expect(read()).rejects.toThrow('incomplete');
    tasks = [];
    changing = true;
    await expect(read()).rejects.toThrow('incomplete');
    changing = false;
    version = 2;
    await expect(read()).rejects.toThrow('version');
    expect(new Set(commands)).toEqual(new Set(['ping', 'status', 'running-tasks']));
  } finally {
    await server.close();
  }
});

it('reports missing original endpoints as unavailable rather than ready with zero tasks', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-missing-'));
  const observer = new NativeRunningAgents({
    homeDirectory: root,
    claudeExecutable: async () => undefined
  });
  try {
    expect(await observer.read('zcode')).toMatchObject({ state: 'unavailable', sessions: [] });
    expect(await observer.read('codex')).toMatchObject({ state: 'unavailable', sessions: [] });
  } finally {
    await observer.close();
    await rm(root, { recursive: true, force: true });
  }
});

it('does not call an unverified desktop protocol a known zero when no owner responds', async () => {
  const server = await fixture('length', (m, send) => {
    send(
      m.method === 'initialize'
        ? {
            type: 'response',
            requestId: m.requestId,
            resultType: 'success',
            result: { clientId: 'reader' }
          }
        : {
            type: 'response',
            requestId: m.requestId,
            resultType: 'error',
            error: 'no-client-found'
          }
    );
  });
  try {
    await expect(
      readCodexDesktopRunning(server.path, ['unowned'], AbortSignal.timeout(2000))
    ).rejects.toThrow('no_owner');
  } finally {
    await server.close();
  }
});
