import { expect, it, vi } from 'vitest';
import {
  NativeHistoryCollector,
  nativeMessageText
} from '../packages/plugins/src/builtin/external-agents/native-history.js';
import { NativeAcpLibrary } from '../packages/plugins/src/builtin/external-agents/native-acp-library.js';

it('keeps conversation order and excludes tools, reasoning and embedded resource bodies', () => {
  const history = new NativeHistoryCollector();
  history.acp({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '问题' } });
  history.acp({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hidden' } });
  history.acp({ sessionUpdate: 'tool_call', content: { type: 'text', text: 'secret' } });
  history.acp({
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'resource', text: 'private' }
  });
  history.acp({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '答案' } });
  expect(history.result().messages).toEqual([
    { role: 'input', text: '问题', index: 0 },
    { role: 'agent', text: '答案', index: 1 }
  ]);
  expect(
    nativeMessageText([
      { type: 'reasoning', text: 'hidden' },
      { type: 'text', text: '答案' }
    ])
  ).toBe('答案');
  history.add('agent', 'x'.repeat(210000));
  expect(history.result().truncated).toBe(true);
  expect(history.result().messages.reduce((n, row) => n + row.text.length, 0)).toBe(200000);
});

it('negotiates read-only ACP replay, filters the session and never prompts or creates a conversation', async () => {
  const notifications = new Set<(method: string, params: Record<string, unknown>) => void>();
  const rpc = {
    notifications,
    request: vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'initialize') {
        expect(params.clientCapabilities).toEqual({});
        return {
          protocolVersion: 1,
          agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }
        };
      }
      if (method === 'session/list')
        return { sessions: [{ sessionId: 'native', cwd: '/native-project' }] };
      if (method === 'session/load') {
        expect(params).toEqual({ sessionId: 'native', cwd: '/native-project', mcpServers: [] });
        for (const listener of notifications) {
          listener('session/update', {
            sessionId: 'other',
            update: {
              sessionUpdate: 'user_message_chunk',
              content: { type: 'text', text: 'other-account' }
            }
          });
          for (const [sessionUpdate, text] of [
            ['user_message_chunk', 'original'],
            ['agent_message_chunk', 'answer']
          ])
            listener('session/update', {
              sessionId: 'native',
              update: { sessionUpdate, content: { type: 'text', text } }
            });
        }
        return {};
      }
      throw new Error(`unexpected execution: ${method}`);
    }),
    close: vi.fn(async () => {})
  };
  const library = new NativeAcpLibrary('hermes-agent', async () => rpc);
  expect((await library.history('native')).messages.map((row) => row.text)).toEqual([
    'original',
    'answer'
  ]);
  expect(rpc.request.mock.calls.map((row) => row[0])).toEqual([
    'initialize',
    'session/list',
    'initialize',
    'session/load'
  ]);
  expect(rpc.close).toHaveBeenCalledTimes(2);
  await expect(library.history('forged')).rejects.toThrow('not_found');
  expect(rpc.request.mock.calls.filter((row) => row[0] === 'session/load')).toHaveLength(1);
  await library.close();
  await expect(library.history('native')).rejects.toThrow('plugin_closed');
});
