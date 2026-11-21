import { expect, it, vi } from 'vitest';
import { desktopProtocol } from '../packages/plugins/src/modules/external-agents/desktop-protocols.js';
import type { DesktopAgentRpc } from '../packages/plugins/src/modules/external-agents/desktop-rpc.js';
function peer(replies: Record<string, unknown>) {
  const request = vi.fn(async (method: string) => replies[method]);
  return {
    request,
    notifications: new Set<(method: string, params: Record<string, unknown>) => void>()
  };
}
const options = () => ({
  cwd: '/test',
  model: 'test',
  signal: new AbortController().signal,
  timeoutMs: 1000
});
it('uses A2A 1.0 SendMessage/GetTask and only accepts a matching terminal task', async () => {
  const rpc = peer({
    ListTasks: { tasks: [] },
    SendMessage: {
      task: { id: 'task', contextId: 'context', status: { state: 'TASK_STATE_WORKING' } }
    },
    GetTask: {
      id: 'task',
      contextId: 'context',
      status: { state: 'TASK_STATE_COMPLETED' },
      artifacts: [{ parts: [{ text: 'answer' }] }]
    }
  });
  const protocol = desktopProtocol('workbuddy', rpc as unknown as DesktopAgentRpc, options());
  await protocol.prepare();
  const bound = vi.fn(async () => {});
  expect(await protocol.execute('user task', 'external-message-id', bound)).toEqual({
    state: 'completed',
    output: 'answer'
  });
  expect(bound).toHaveBeenCalledWith('task', 'context');
  expect(rpc.request).toHaveBeenCalledWith(
    'SendMessage',
    expect.objectContaining({
      message: {
        messageId: 'external-message-id',
        role: 'ROLE_USER',
        parts: [{ text: 'user task' }]
      }
    }),
    1000
  );
});
it('does not interpret an arbitrary message or task acceptance as completion', async () => {
  const rpc = peer({ SendMessage: { message: { parts: [{ text: 'success' }] } } });
  const protocol = desktopProtocol('workbuddy', rpc as unknown as DesktopAgentRpc, options());
  await expect(protocol.execute('task', 'id', async () => {})).rejects.toThrow('a2a_task_required');
});
it('rejects task substitution during polling', async () => {
  const rpc = peer({
    SendMessage: { task: { id: 'a', contextId: 'c', status: { state: 'TASK_STATE_WORKING' } } },
    GetTask: { id: 'b', contextId: 'c', status: { state: 'TASK_STATE_COMPLETED' } }
  });
  await expect(
    desktopProtocol('workbuddy', rpc as unknown as DesktopAgentRpc, options()).execute(
      'task',
      'id',
      async () => {}
    )
  ).rejects.toThrow('task_mismatch');
});
it('refuses permission escalation and requires an actual A2A cancellation acknowledgement', async () => {
  const rpc = peer({
    SendMessage: {
      task: { id: 'a', contextId: 'c', status: { state: 'TASK_STATE_INPUT_REQUIRED' } }
    },
    CancelTask: { id: 'a', status: { state: 'TASK_STATE_WORKING' } }
  });
  await expect(
    desktopProtocol('workbuddy', rpc as unknown as DesktopAgentRpc, options()).execute(
      'task',
      'id',
      async () => {}
    )
  ).rejects.toThrow('cancellation_unconfirmed');
});
it('validates the ZCode protocol and approval mode before sending any task', async () => {
  const rpc = peer({
    'runtime/capabilities': {},
    'session/create': {
      protocol: { name: 'ZCode Protocol', version: 2 },
      session: { sessionId: 'x' },
      settings: { permission: { mode: 'guarded' } }
    }
  });
  await expect(
    desktopProtocol('zcode', rpc as unknown as DesktopAgentRpc, options()).prepare()
  ).rejects.toThrow('version_unsupported');
  expect(rpc.request.mock.calls.map(([method]) => method)).not.toContain('session/send');
});
it.each([true, false])(
  'returns only a one-time WorkBuddy decision (%s) on the same A2A task',
  async (approved) => {
    const rpc = peer({});
    const permission = vi.fn(async () => approved);
    rpc.request
      .mockResolvedValueOnce({
        task: {
          id: 'task',
          contextId: 'context',
          status: {
            state: 'TASK_STATE_INPUT_REQUIRED',
            message: {
              taskId: 'task',
              contextId: 'context',
              messageId: 'ask',
              parts: [
                {
                  metadata: { codebuddy_type: 'tool_permission', codebuddy_version: '1.0' },
                  data: {
                    toolCallId: 'write-1',
                    toolName: 'Write',
                    input: { file_path: 'a', content: 'hello' },
                    options: [
                      { kind: 'allow_always', optionId: 'always' },
                      { kind: 'allow_once', optionId: 'once' },
                      { kind: 'reject_once', optionId: 'no' }
                    ]
                  }
                }
              ]
            }
          }
        }
      })
      .mockResolvedValueOnce({
        task: { id: 'task', contextId: 'context', status: { state: 'TASK_STATE_COMPLETED' } }
      });
    const protocol = desktopProtocol('workbuddy', rpc as unknown as DesktopAgentRpc, {
      ...options(),
      writable: true,
      requestPermission: permission
    });
    await protocol.execute('write', 'message', async () => {});
    expect(permission).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: 'write-1', toolName: 'Write' })
    );
    expect(rpc.request).toHaveBeenLastCalledWith(
      'SendMessage',
      expect.objectContaining({
        message: expect.objectContaining({
          taskId: 'task',
          contextId: 'context',
          parts: [
            expect.objectContaining({
              data: { toolCallId: 'write-1', optionId: approved ? 'once' : 'no' }
            })
          ]
        })
      }),
      1000
    );
  }
);
it('does not preauthorize ZCode writes and rejects wrong-session or persistent-only requests', async () => {
  const rpc = peer({
    'session/create': {
      protocol: { name: 'ZCode Protocol', version: 1 },
      session: { sessionId: 'owned' },
      settings: { permission: { mode: 'build' } }
    }
  });
  const permission = vi.fn(async () => true);
  const controller = new AbortController();
  const protocol = desktopProtocol('zcode', rpc as unknown as DesktopAgentRpc, {
    ...options(),
    signal: controller.signal,
    writable: true,
    requestPermission: permission
  });
  await protocol.prepare();
  const create = (rpc.request.mock.calls as unknown[][]).find(
    ([method]) => method === 'session/create'
  )?.[1] as Record<string, unknown>;
  expect(create.toolAllowlist).toBeUndefined();
  expect(create.toolDenylist).toContain('Bash');
  const request = {
    sessionId: 'owned',
    requestId: 'req',
    toolCallId: 'call',
    toolName: 'Write',
    input: { path: 'a', content: 'a' },
    options: [{ response: { decision: 'allow' } }]
  };
  expect(await protocol.requestPermission!({ ...request, sessionId: 'other' })).toMatchObject({
    decision: 'deny'
  });
  expect(
    await protocol.requestPermission!({
      ...request,
      options: [{ response: { decision: 'allow', permissionUpdates: [] } }]
    })
  ).toMatchObject({ decision: 'deny' });
  expect(permission).not.toHaveBeenCalled();
  expect(await protocol.requestPermission!(request)).toEqual({ decision: 'allow' });
  controller.abort();
  expect(await protocol.requestPermission!(request)).toEqual({ decision: 'deny' });
});

it('streams ZCode activities only for the bound session and observed turn, and detaches at completion', async () => {
  const rpc = {
    ...peer({
      'session/create': {
        protocol: { name: 'ZCode Protocol', version: 1 },
        session: { sessionId: 's' },
        settings: { permission: { mode: 'build' } }
      },
      'session/send': { accepted: true }
    }),
    ended: new Promise<void>(() => {})
  };
  const onActivity = vi.fn();
  const p = desktopProtocol('zcode', rpc as unknown as DesktopAgentRpc, {
    ...options(),
    onActivity
  });
  await p.prepare();
  const task = p.execute('task', 'm', async () => {});
  await Promise.resolve();
  const emit = (sessionId: string, turnId: string, type: string, payload = {}) => {
    for (const cb of rpc.notifications) cb('session/event', { sessionId, turnId, type, payload });
  };
  emit('other', 't', 'turn.started');
  emit('s', 't', 'turn.started');
  emit('s', 'other', 'model.streaming', { kind: 'text_delta', delta: 'foreign' });
  emit('s', 't', 'model.streaming', { kind: 'text_delta', delta: 'answer' });
  emit('s', 'other', 'turn.completed', { response: 'foreign final' });
  emit('s', 't', 'turn.completed', { response: 'answer' });
  expect(await task).toEqual({ state: 'completed', output: 'answer' });
  expect(onActivity).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(onActivity.mock.calls)).not.toContain('foreign');
  expect(rpc.notifications.size).toBe(0);
});
