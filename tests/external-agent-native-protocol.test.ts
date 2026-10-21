import { expect, it, vi } from 'vitest';
import { CodexNativeLibrary } from '../packages/plugins/src/builtin/external-agents/codex-library.js';
import { DesktopExternalAgentLibrary } from '../packages/plugins/src/builtin/external-agents/library.js';

function peer(
  handler: (method: string, params: Record<string, unknown>) => Record<string, unknown>
) {
  return {
    request: vi.fn(async (method, params) => handler(method, params)),
    notify: vi.fn(),
    close: vi.fn(async () => {})
  };
}
it('uses native project names and paginated all-provider sessions, without loading or running them', async () => {
  const rpc = peer((method, params) => {
    if (method === 'initialize') return { userAgent: 'codex-test' };
    if (method === 'project/list')
      return { data: [{ name: 'Native project', roots: [{ path: '/repo' }] }] };
    if (method === 'thread/list')
      return params.cursor
        ? { data: [{ id: 'other', name: 'Second', cwd: '/second', updatedAt: 100 }] }
        : {
            data: [
              {
                id: 'native',
                name: 'Original',
                preview: 'do not replace title',
                cwd: '/repo',
                updatedAt: 101
              }
            ],
            nextCursor: 'opaque'
          };
    throw new Error('unexpected mutation');
  });
  const data = await new CodexNativeLibrary(async () => rpc).read();
  expect(data.source).toBe('native-protocol');
  expect(data.projects).toContainEqual({ name: 'Native project', path: '/repo' });
  expect(data.sessions.map((s) => s.title)).toEqual(['Original', 'Second']);
  expect(rpc.request).toHaveBeenCalledWith(
    'thread/list',
    expect.objectContaining({ modelProviders: [], useStateDbOnly: true })
  );
  expect(rpc.close).toHaveBeenCalledOnce();
});
it('fails closed on a repeated native cursor and does not silently switch to a metadata reader', async () => {
  const rpc = peer((method) => (method === 'initialize' ? {} : { data: [], nextCursor: 'same' }));
  const native = new CodexNativeLibrary(async () => rpc);
  const library = new DesktopExternalAgentLibrary('/unavailable', { codex: native });
  await expect(library.read('codex')).rejects.toThrow('repeated_cursor');
  expect(rpc.close).toHaveBeenCalledOnce();
});
it('projects user and assistant history only, in chronological order, with a visible partial marker', async () => {
  const rpc = peer((method) =>
    method === 'thread/items/list'
      ? {
          nextCursor: 'earlier',
          data: [
            { item: { type: 'agentMessage', text: 'Answer' } },
            { item: { type: 'commandExecution', aggregatedOutput: 'private-tool-output' } },
            {
              item: {
                type: 'userMessage',
                content: [
                  { type: 'text', text: 'Question' },
                  { type: 'image', url: 'private-url' }
                ]
              }
            }
          ]
        }
      : {}
  );
  const history = await new CodexNativeLibrary(async () => rpc).history('native-ref');
  expect(history).toEqual({
    state: 'ready',
    truncated: true,
    messages: [
      { role: 'input', text: 'Question', index: 0 },
      { role: 'agent', text: 'Answer', index: 1 }
    ]
  });
  expect(rpc.request.mock.calls.map((call) => call[0])).toEqual([
    'initialize',
    'thread/read',
    'thread/items/list'
  ]);
  expect(rpc.close).toHaveBeenCalledOnce();
});

it('omits native turns already represented by KeeCo runs without replaying or deleting history', async () => {
  const rpc = peer((method) =>
    method === 'thread/items/list'
      ? {
          data: [
            {
              turnId: 'keeco-owned-turn',
              item: { type: 'agentMessage', text: 'Already in the shared timeline' }
            },
            { turnId: 'original-turn', item: { type: 'agentMessage', text: 'Native history' } }
          ]
        }
      : {}
  );
  const history = await new CodexNativeLibrary(async () => rpc).history('native-ref', [
    'keeco-owned-turn'
  ]);
  expect(history.messages.map((message) => message.text)).toEqual(['Native history']);
  expect(rpc.request.mock.calls.map((call) => call[0])).not.toContain('thread/resume');
});

it('retains structured peer phases and tool output while importing history through read-only methods', async () => {
  const rpc = peer((method) =>
    method === 'thread/items/list'
      ? {
          data: [
            {
              turnId: 'turn',
              item: { id: 'final', type: 'agentMessage', phase: 'final_answer', text: 'Final' }
            },
            {
              turnId: 'turn',
              item: {
                id: 'tool',
                type: 'commandExecution',
                command: 'pwd',
                aggregatedOutput: '/project',
                exitCode: 0
              }
            },
            {
              turnId: 'turn',
              item: { id: 'progress', type: 'agentMessage', phase: 'commentary', text: 'Checking' }
            },
            {
              turnId: 'turn',
              item: {
                id: 'user',
                type: 'userMessage',
                content: [{ type: 'text', text: 'Question' }]
              }
            }
          ]
        }
      : {}
  );
  const history = await new CodexNativeLibrary(async () => rpc).history('thread');
  expect(history.activities?.map((x) => x.kind)).toEqual(['input', 'message', 'tool', 'message']);
  expect(history.activities?.at(-1)?.phase).toBe('final_answer');
  expect(history.activities?.[2]).toMatchObject({ output: '/project', status: 'succeeded' });
  expect(rpc.request.mock.calls.map((x) => x[0])).toEqual([
    'initialize',
    'thread/read',
    'thread/items/list'
  ]);
});

it('keeps legacy messages visible when a history page mixes structured and older id-less entries', async () => {
  const rpc = peer((method) =>
    method === 'thread/items/list'
      ? {
          data: [
            { turnId: 'turn', item: { type: 'agentMessage', text: 'Older final' } },
            {
              turnId: 'turn',
              item: { id: 'progress', type: 'agentMessage', phase: 'commentary', text: 'Progress' }
            }
          ]
        }
      : {}
  );
  const history = await new CodexNativeLibrary(async () => rpc).history('thread');
  expect(history.activities).toBeUndefined();
  expect(history.messages.map((x) => x.text)).toEqual(['Progress', 'Older final']);
});
