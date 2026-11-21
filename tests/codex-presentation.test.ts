import { expect, it } from 'vitest';
import { CodexPresentation } from '../packages/plugins/src/modules/external-agents/codex-presentation.js';

const params = { threadId: 'thread-a', turnId: 'turn-a' };
const event = (fold: CodexPresentation, method: string, data: Record<string, unknown>) =>
  fold.consume(method, { ...params, ...data });
const fold = () => new CodexPresentation(params.threadId, params.turnId);

it('keeps command outcome, refusal, cancellation and turn completion independent', () => {
  const p = fold();
  for (const [id, status, exitCode] of [
    ['search', 'failed', 1],
    ['refused', 'declined', 1],
    ['cancel', 'interrupted', 130]
  ] as const)
    p.item({ id, type: 'commandExecution', status, exitCode });
  expect(p.items.get('search')?.result).toEqual({
    nativeStatus: 'failed',
    outcome: 'nonzero_exit',
    exitCode: 1
  });
  expect(p.items.get('refused')?.result?.outcome).toBe('declined');
  expect(p.items.get('cancel')).toMatchObject({
    status: 'canceled',
    result: { outcome: 'canceled' }
  });
  p.finish('completed');
  expect(p.items.get('turn-state')).toMatchObject({ kind: 'turn', status: 'succeeded' });
  expect(p.items.get('search')?.status).toBe('failed');
});

it('folds text by item, replaces delta text with its receipt, and ignores duplicates and late deltas', () => {
  const p = fold();
  event(p, 'item/started', {
    item: { id: 'm', type: 'agentMessage', phase: 'final_answer', text: '' }
  });
  event(p, 'item/agentMessage/delta', { itemId: 'm', delta: 'Hel' });
  expect(event(p, 'item/agentMessage/delta', { itemId: 'm', delta: 'lo' })[0]?.text).toBe('Hello');
  const completed = {
    item: { id: 'm', type: 'agentMessage', phase: 'final_answer', text: 'Hello!' }
  };
  event(p, 'item/completed', completed);
  expect(event(p, 'item/completed', completed)).toEqual([]);
  expect(event(p, 'item/agentMessage/delta', { itemId: 'm', delta: 'late' })).toEqual([]);
  expect(p.items.size).toBe(1);
  expect(p.output()).toBe('Hello!');
});

it('keeps commentary out of the final answer and only exposes peer reasoning summaries', () => {
  const p = fold();
  event(p, 'item/completed', {
    item: { id: 'c', type: 'agentMessage', phase: 'commentary', text: 'Checking' }
  });
  event(p, 'item/reasoning/textDelta', { itemId: 'r', delta: 'PRIVATE' });
  event(p, 'item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 1, delta: 'Second' });
  event(p, 'item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: 'First' });
  event(p, 'item/completed', {
    item: { id: 'r', type: 'reasoning', summary: ['First', 'Second'], content: ['PRIVATE'] }
  });
  event(p, 'item/completed', {
    item: { id: 'f', type: 'agentMessage', phase: 'final_answer', text: 'Done' }
  });
  expect(p.output()).toBe('Done');
  expect(p.items.get('r')?.text).toBe('First\n\nSecond');
  expect(JSON.stringify([...p.items.values()])).not.toContain('PRIVATE');
});

it('updates one plan snapshot, preserves unfinished steps, and does not invent tool success at turn end', () => {
  const p = fold();
  event(p, 'turn/plan/updated', {
    plan: [
      { step: 'Inspect', status: 'completed' },
      { step: 'Test', status: 'inProgress' }
    ]
  });
  event(p, 'item/started', {
    item: { id: 'command', type: 'commandExecution', command: 'npm test' }
  });
  event(p, 'item/commandExecution/outputDelta', { itemId: 'command', delta: 'partial' });
  p.finish('completed');
  expect(p.items.get('turn-plan')).toMatchObject({
    status: 'unknown',
    steps: [
      { text: 'Inspect', status: 'completed' },
      { text: 'Test', status: 'in_progress' }
    ]
  });
  expect(p.items.get('command')).toMatchObject({ status: 'unknown', output: 'partial' });
  expect(event(p, 'item/completed', { item: { id: 'command', type: 'commandExecution' } })).toEqual(
    []
  );
});

it('rejects foreign turns and threads and records actual tool failure and confirmed cancellation', () => {
  const p = fold();
  expect(
    event(p, 'item/agentMessage/delta', { threadId: 'other', itemId: 'm', delta: 'wrong' })
  ).toEqual([]);
  expect(event(p, 'turn/plan/updated', { turnId: 'other', plan: [] })).toEqual([]);
  event(p, 'item/completed', {
    item: {
      id: 'cmd',
      type: 'commandExecution',
      command: 'false',
      exitCode: 1,
      aggregatedOutput: 'failed'
    }
  });
  event(p, 'item/started', { item: { id: 'tool', type: 'mcpToolCall' } });
  p.finish('interrupted');
  expect(p.items.get('cmd')?.status).toBe('failed');
  expect(p.items.get('tool')?.status).toBe('canceled');
});

it('bounds large outputs and keeps an explicit truncation fact', () => {
  const p = fold();
  event(p, 'item/commandExecution/outputDelta', { itemId: 'command', delta: 'x'.repeat(30_000) });
  expect(p.items.get('command')?.output).toHaveLength(24_000);
  expect(p.items.get('command')?.truncated).toBe(true);
});

it('preserves early deltas when a late start supplies an empty text snapshot', () => {
  const p = fold();
  event(p, 'item/agentMessage/delta', { itemId: 'm', delta: 'Already received' });
  event(p, 'item/started', {
    item: { id: 'm', type: 'agentMessage', text: '', phase: 'final_answer' }
  });
  expect(p.items.get('m')).toMatchObject({ text: 'Already received', phase: 'final_answer' });
});

it('keeps tool text but never embeds binary content or private result envelopes', () => {
  const p = fold();
  event(p, 'item/completed', {
    item: {
      id: 'm',
      type: 'mcpToolCall',
      result: {
        content: [
          { type: 'text', text: 'visible result' },
          { type: 'image', data: 'PRIVATE-BINARY' }
        ],
        private: 'PRIVATE-FIELD'
      }
    }
  });
  expect(p.items.get('m')?.output).toBe('visible result\n[非文本内容]');
  expect(JSON.stringify([...p.items.values()])).not.toContain('PRIVATE');
});
