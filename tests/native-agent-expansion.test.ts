import { expect, it, vi } from 'vitest';
import { kimiWorkTranscript } from '../packages/plugins/src/modules/external-agents/kimi-work-library.js';
import { NativeAcpLibrary } from '../packages/plugins/src/modules/external-agents/native-acp-library.js';

it('reads Kimi Work wire text in order without runtime injections, thought or tool bodies', () => {
  const wire = [
    { type: 'metadata', protocol_version: '1.4' },
    {
      type: 'context.append_message',
      message: {
        role: 'user',
        origin: { kind: 'user' },
        content: [{ type: 'text', text: 'question' }]
      }
    },
    {
      type: 'context.append_message',
      message: {
        role: 'user',
        origin: { kind: 'injection' },
        content: [{ type: 'text', text: 'private instruction' }]
      }
    },
    ...[
      { type: 'step.begin', uuid: 'step' },
      {
        type: 'content.part',
        uuid: 'thought',
        part: { type: 'think', think: 'private reasoning' }
      },
      { type: 'content.part', uuid: 'a', part: { type: 'text', text: 'an' } },
      { type: 'content.part', uuid: 'b', part: { type: 'text', text: 'swer' } },
      { type: 'content.part', uuid: 'b', part: { type: 'text', text: 'swer' } },
      { type: 'tool.result', uuid: 'tool', content: 'private tool output' }
    ].map((event) => ({ type: 'context.append_loop_event', event })),
    { type: 'context.apply_compaction', summary: 'private compaction' },
    {
      type: 'context.append_message',
      message: { role: 'user', origin: { kind: 'user' }, content: [{ type: 'text', text: 'next' }] }
    }
  ]
    .map((value) => JSON.stringify(value))
    .join('\n');
  expect(kimiWorkTranscript(wire).messages).toEqual([
    { role: 'input', text: 'question', index: 0 },
    { role: 'agent', text: 'answer', index: 1 },
    { role: 'input', text: 'next', index: 2 }
  ]);
  expect(kimiWorkTranscript(wire.replace('1.4', '2.0')).state).toBe('unsupported');
});

it('requires Cursor native authentication before listing or replaying its existing conversations', async () => {
  const notifications = new Set<(method: string, params: Record<string, unknown>) => void>();
  const rpc = {
    notifications,
    request: vi.fn(async (method: string): Promise<Record<string, unknown>> => {
      if (method === 'initialize')
        return {
          protocolVersion: 1,
          authMethods: [{ id: 'cursor_login' }],
          agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }
        };
      if (method === 'authenticate') return {};
      if (method === 'session/list') return { sessions: [{ sessionId: 'original', cwd: '/repo' }] };
      if (method === 'session/load') {
        for (const listener of notifications)
          listener('session/update', {
            sessionId: 'original',
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'native answer' }
            }
          });
        return {};
      }
      throw new Error('unexpected execution');
    }),
    close: vi.fn(async () => {})
  };
  const library = new NativeAcpLibrary('cursor', async () => rpc);
  expect((await library.history('original')).messages[0]?.text).toBe('native answer');
  expect(rpc.request.mock.calls.map(([method]) => method)).toEqual([
    'initialize',
    'authenticate',
    'session/list',
    'initialize',
    'authenticate',
    'session/load'
  ]);
  expect(rpc.close).toHaveBeenCalledTimes(2);
  rpc.request.mockImplementation(async (method) => {
    if (method === 'initialize')
      return { protocolVersion: 1, authMethods: [{ id: 'cursor_login' }] };
    throw Object.assign(new Error('rejected'), { protocolCode: -32602 });
  });
  expect(await library.authentication()).toBe('signed-out');
  await library.close();
});
