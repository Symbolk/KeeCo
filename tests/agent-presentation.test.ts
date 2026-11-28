import { expect, it } from 'vitest';
import { AgentPresentation } from '../packages/plugins/src/modules/external-agents/agent-presentation.js';

it('classifies both Claude file search tools as file discovery', () => {
  const presentation = new AgentPresentation('thread', 'turn');
  presentation.claude({
    type: 'assistant',
    message: {
      id: 'message',
      content: [
        { type: 'tool_use', id: 'grep', name: 'Grep', input: { pattern: 'text' } },
        { type: 'tool_use', id: 'glob', name: 'Glob', input: { pattern: '*.md' } }
      ]
    }
  });
  expect(presentation.items.get('tool:grep')?.toolType).toBe('fileFind');
  expect(presentation.items.get('tool:glob')?.toolType).toBe('fileFind');
});

it('folds ACP chunks, partial tool updates and plan snapshots without private thoughts or input echoes', () => {
  const p = new AgentPresentation('thread', 'turn');
  p.acp({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '正在' } });
  p.acp({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '检查' } });
  p.acp({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'private' } });
  p.acp({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'echo' } });
  p.acp({ sessionUpdate: 'plan', entries: [{ content: '检查', status: 'in_progress' }] });
  p.acp({
    sessionUpdate: 'tool_call',
    toolCallId: 'read',
    title: '读取',
    kind: 'read',
    rawInput: { path: 'a.ts' }
  });
  p.acp({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'read',
    status: 'completed',
    content: [{ type: 'content', content: { type: 'text', text: '文件内容' } }]
  });
  p.acp({ sessionUpdate: 'tool_call_update', toolCallId: 'read', status: 'in_progress' });
  p.acp({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '已完成' } });
  p.acp({ sessionUpdate: 'plan', entries: [{ content: '检查', status: 'completed' }] });
  expect(p.finish('completed', '正在检查已完成').output).toBe('已完成');
  expect([...p.items.values()]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: 'tool',
        status: 'succeeded',
        title: '读取',
        output: '文件内容',
        input: '{"path":"a.ts"}'
      }),
      expect.objectContaining({ kind: 'plan', status: 'succeeded' }),
      expect.objectContaining({ kind: 'message', phase: 'final_answer', text: '已完成' })
    ])
  );
  expect(p.items.get('turn-state')).toMatchObject({ kind: 'turn', status: 'succeeded' });
  expect(p.items.size).toBe(5);
  expect(JSON.stringify([...p.items.values()])).not.toMatch(/private|echo/);
  expect(
    p.acp({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'late' } })
  ).toEqual([]);
});

it('converges Claude partial text and assistant snapshots, tool results and TodoWrite', () => {
  const p = new AgentPresentation('s', 't');
  const stream = (event: Record<string, unknown>) => p.claude({ type: 'stream_event', event });
  stream({ type: 'message_start', message: { id: 'm' } });
  stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
  stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '检查中' } });
  const snapshot = {
    type: 'assistant',
    uuid: 'event',
    message: {
      id: 'm',
      content: [
        { type: 'text', text: '检查中' },
        { type: 'tool_use', id: 'read', name: 'Read', input: { file_path: 'a' } },
        { type: 'thinking', thinking: 'private' }
      ]
    }
  };
  p.claude(snapshot);
  expect(p.claude(snapshot)).toEqual([]);
  p.claude({
    type: 'user',
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'read', content: 'data', is_error: true }]
    }
  });
  p.claude({
    type: 'assistant',
    message: {
      id: 'plan',
      content: [
        {
          type: 'tool_use',
          id: 'todo',
          name: 'TodoWrite',
          input: { todos: [{ content: '复核', status: 'completed' }] }
        }
      ]
    }
  });
  p.claude({
    type: 'assistant',
    message: { id: 'final', content: [{ type: 'text', text: '结果' }] }
  });
  p.finish('completed', '结果');
  expect([...p.items.values()].filter((x) => x.kind === 'message').map((x) => x.text)).toEqual([
    '检查中',
    '结果'
  ]);
  expect(p.items.get('tool:read')).toMatchObject({
    status: 'failed',
    output: 'data',
    toolType: 'fileRead'
  });
  expect(p.items.get('plan')).toMatchObject({
    status: 'succeeded',
    steps: [{ text: '复核', status: 'completed' }]
  });
});

it('merges ZCode deltas across tools, deduplicates events and excludes reasoning', () => {
  const p = new AgentPresentation('s', 't');
  const delta = {
    eventId: '1',
    type: 'model.streaming',
    payload: { kind: 'text_delta', assistantMessageId: 'm', delta: '开始' }
  };
  p.zcode(delta);
  expect(p.zcode(delta)).toEqual([]);
  p.zcode({ type: 'model.streaming', payload: { kind: 'reasoning_delta', delta: 'private' } });
  p.zcode({
    type: 'tool.updated',
    payload: { kind: 'started', toolCallId: 'x', toolName: 'Read', input: { path: 'file' } }
  });
  p.zcode({
    type: 'tool.updated',
    payload: { kind: 'result', toolCallId: 'x', result: { success: true, output: 'contents' } }
  });
  p.zcode({
    type: 'model.streaming',
    payload: { kind: 'text_delta', assistantMessageId: 'm', delta: '完成' }
  });
  p.finish('completed', '开始完成');
  expect(p.items.get('text:m')).toMatchObject({ text: '开始完成', phase: 'final_answer' });
  expect(p.items.get('tool:x')).toMatchObject({
    status: 'succeeded',
    output: 'contents',
    title: 'Read'
  });
  expect(p.items.get('turn-state')).toMatchObject({ kind: 'turn', status: 'succeeded' });
  expect(p.items.size).toBe(3);
});

it('replaces A2A snapshots on repeated polls and preserves observed resource evidence', () => {
  const p = new AgentPresentation('s', 't');
  const task = { artifacts: [{ artifactId: 'a', parts: [{ text: 'one' }] }] };
  p.a2a(task);
  expect(p.a2a(task)).toEqual([]);
  p.a2a({ artifacts: [{ artifactId: 'a', parts: [{ text: 'one two' }] }] });
  p.resource({
    id: 'read',
    title: 'Read',
    type: 'read',
    status: 'completed',
    output: 'owned file'
  });
  p.finish('completed', 'one two');
  expect(p.items.get('tool:read')?.evidence).toBe('keeco-observed');
  expect([...p.items.values()].filter((x) => x.text === 'one two')).toHaveLength(1);
});

it.each(['unknown', 'failed', 'interrupted'] as const)(
  'never invents completion after %s',
  (state) => {
    const p = new AgentPresentation('s', 't');
    p.acp({ sessionUpdate: 'tool_call', toolCallId: 'x', title: '运行' });
    p.acp({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'partial' } });
    p.finish(state);
    expect(
      [...p.items.values()].every(
        (x) => x.status === (state === 'interrupted' ? 'canceled' : state)
      )
    ).toBe(true);
    expect([...p.items.values()].some((x) => x.phase === 'final_answer')).toBe(false);
  }
);

it('caps retained output and treats empty plans as replacement snapshots', () => {
  const p = new AgentPresentation('s', 't');
  p.acp({ sessionUpdate: 'tool_call', toolCallId: 'x', rawOutput: 'x'.repeat(30000) });
  expect(p.items.get('tool:x')).toMatchObject({ truncated: true });
  expect(p.items.get('tool:x')?.output).toHaveLength(24000);
  p.acp({ sessionUpdate: 'plan', entries: [{ content: 'a', status: 'pending' }] });
  p.acp({ sessionUpdate: 'plan', entries: [] });
  expect(p.items.get('plan')?.steps).toEqual([]);
});
