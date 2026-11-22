import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CollaborationActivity, {
  memberActivityRows,
  CollaborationTasks
} from './CollaborationActivity';
import {
  sessionAgentMembers,
  memberConversation,
  coordinatorView,
  withMemberArrivals
} from './memberConversation';
import { initialSessionViewState } from './sessionReducer';
import type { TurnEntry, TimelineEntry } from './timelinePresentation';
import { collaborationActivities } from './collaborationTasks';
import type { SessionItemView } from './types';
afterEach(cleanup);
const item = (id: string, state: string, extra: Record<string, unknown> = {}): SessionItemView => ({
  itemId: `delegation:${id}`,
  sessionId: 'session',
  kind: 'call',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cursor',
  audience: 'members',
  payload: {
    lastEventType: 'delegation.updated',
    delegationId: id,
    parentRunId: 'root',
    participantKind: 'agent',
    title: `任务 ${id}`,
    delegationState: state,
    ...extra
  }
});

describe('Session agent conversations', () => {
  it('separates who initiated a member from its execution status, including nested delegations', async () => {
    const rows = [
      item('manager', 'dispatched', {
        childRunId: 'review',
        memberRole: '审阅员',
        participation: { kind: 'assigned', actorType: 'human', actorId: '采购负责人' }
      }),
      item('nested', 'settled', {
        parentRunId: 'review',
        childRunId: 'n',
        memberRole: '核算员',
        participation: { kind: 'delegated', runId: 'review', depth: 2 }
      }),
      item('self', 'settled', { memberRole: '校验员', participation: { kind: 'self' } }),
      item('legacy', 'failed', { memberRole: '资料员' })
    ];
    render(
      <CollaborationActivity
        rows={memberActivityRows(sessionAgentMembers(rows), initialSessionViewState)}
        onOpen={vi.fn()}
      />
    );
    const count = screen.getByRole('button', { name: '参与智能体 4' });
    expect(count.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.mouseEnter(count);
    await screen.findByRole('dialog');
    for (const [name, origin, status] of [
      ['审阅员', '由采购负责人分配', '已派发'],
      ['核算员', '由审阅员委派', '已完成'],
      ['校验员', '主动加入', '已完成'],
      ['资料员', '来源未记录', '失败']
    ]) {
      const row = screen.getByRole('button', { name: '查看' + name + '的会话' });
      expect(row.textContent).toContain(origin);
      expect(row.textContent).toContain(status);
    }
  });
  it('lists only evidenced agents and opens a stable member tab', async () => {
    const rows = [
      item('a', 'settled', { childRunId: 'child', memberRole: '库存员' }),
      item('b', 'waiting_question'),
      item('graph', 'failed', { participantKind: 'graph' }),
      {
        ...item('prose', 'settled'),
        kind: 'agent_message' as const,
        payload: { text: 'three agents finished' }
      }
    ];
    const open = vi.fn();
    const loadOlder = vi.fn();
    render(
      <CollaborationActivity
        rows={memberActivityRows(sessionAgentMembers(rows), initialSessionViewState)}
        onOpen={open}
        onLoadOlder={loadOlder}
      />
    );
    expect(screen.getAllByRole('button')).toHaveLength(1);
    const count = screen.getByRole('button', { name: '参与智能体 2' });
    fireEvent.click(count);
    await screen.findByRole('dialog');
    expect(screen.getByText('等待答复')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '查看库存员的会话' }));
    expect(open).toHaveBeenCalledWith('delegation:a', '库存员');
    expect(count.getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(count, { key: 'Enter' });
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: '查看KeeCo的会话' })).toBeNull();
    const member = screen.getByRole('button', { name: '查看库存员的会话' });
    await waitFor(() => expect(document.activeElement).toBe(member));
    fireEvent.click(screen.getByRole('button', { name: '加载更早记录' }));
    expect(loadOlder).toHaveBeenCalledOnce();
    fireEvent.keyDown(member, { key: 'Escape' });
    expect(count.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(count);
  });
  it('keeps nested and retried admissions at their original positions after settlement', () => {
    const at = (second: number) => new Date(second * 1000).toISOString();
    const step = (id: string, second: number): TimelineEntry => ({
      kind: 'item',
      item: { ...item(id, 'settled'), itemId: id, payload: { timelineAt: at(second) } }
    });
    const turn: TurnEntry = {
      key: 'turn',
      kind: 'turn',
      runIds: ['root'],
      startedAt: 0,
      running: false,
      inline: [step('before', 1), step('between', 5)],
      answer: step('answer', 12),
      surfaces: [],
      files: [],
      notices: []
    };
    const members = sessionAgentMembers([
      item('retry', 'settled', { childRunId: 'second', createdAt: at(14) }),
      item('nested', 'settled', { parentRunId: 'first', childRunId: 'child', createdAt: at(8) }),
      item('original', 'failed', { childRunId: 'first', createdAt: at(3), updatedAt: at(20) }),
      item('queued', 'pending', { createdAt: at(6) }),
      item('denied', 'failed', { createdAt: at(7) })
    ]);
    const out = withMemberArrivals([turn], members, initialSessionViewState);
    const keys = (rows: TimelineEntry[]) =>
      rows.map((e) => (e.kind === 'item' ? (e.memberArrival ?? e.item.itemId) : e.itemId));
    expect(out[0]?.kind === 'turn' && keys(out[0].inline)).toEqual([
      'before',
      'delegation:original',
      'between',
      'delegation:nested'
    ]);
    expect(out[1]).toMatchObject({ memberArrival: 'delegation:retry' });
    expect(out).toHaveLength(2);
    expect(withMemberArrivals([turn], [], initialSessionViewState)[0]).toBe(turn);
  });
  it('counts a retried role once, keeps parallel workers separate and uses bound identity across runs', () => {
    const at = (n: number) => new Date(n * 1000).toISOString();
    const members = sessionAgentMembers([
      item('retry', 'running', { memberRole: '甲', childRunId: 'b', createdAt: at(4) }),
      item('old', 'failed', {
        memberRole: '甲',
        childRunId: 'a',
        createdAt: at(1),
        updatedAt: at(3)
      }),
      item('parallel', 'running', { memberRole: '甲', childRunId: 'c', createdAt: at(5) }),
      item('known1', 'settled', { memberRole: '同名', memberAgentId: 'one', createdAt: at(6) }),
      item('known2', 'settled', { memberRole: '同名', memberAgentId: 'two', createdAt: at(7) }),
      item('renamed', 'settled', {
        memberRole: '新名字',
        memberAgentId: 'one',
        parentRunId: 'other',
        createdAt: at(8)
      })
    ]);
    const rows = memberActivityRows(members, initialSessionViewState);
    expect(rows.map((r) => r.name)).toEqual(['甲', '甲', '新名字', '同名']);
    expect(rows[0]).toMatchObject({ key: 'delegation:old', status: 'running' });
    const turn: TurnEntry = {
      kind: 'turn',
      key: 'root',
      runIds: ['root'],
      inline: [],
      running: false,
      files: [],
      surfaces: [],
      notices: []
    };
    const [result] = withMemberArrivals([turn], members, initialSessionViewState);
    expect(
      result?.kind === 'turn' && result.inline.map((e) => e.kind === 'item' && e.memberArrival)
    ).toEqual(['delegation:old', 'delegation:parallel', 'agent:one', 'agent:two']);
  });
  it('keeps legacy finish calls and their settled answer without repeating a finish summary', () => {
    const source = item('m', 'settled', {
      childRunId: 'c',
      detail: JSON.stringify({ result: JSON.stringify('结果') })
    });
    const finish = {
      ...source,
      itemId: 'finish',
      parentItemId: source.itemId,
      payload: { runId: 'c', callId: 'done', tool: 'agent.finish', memberMessage: '结果' }
    };
    const items = [source, finish];
    const state = {
      ...initialSessionViewState,
      items: Object.fromEntries(items.map((x) => [x.itemId, x])),
      itemOrder: items.map((x) => x.itemId)
    };
    const stream = memberConversation(state, sessionAgentMembers(items)[0]!);
    expect(stream.itemOrder).toEqual([
      source.itemId + '/assignment',
      'finish',
      source.itemId + '/reply'
    ]);
  });
  it('keeps sibling messages and live previews out of the selected stream; an invalid receipt never supplies an answer', () => {
    const assigned = item('a', 'settled', {
      childRunId: 'child',
      detail: JSON.stringify({ result: JSON.stringify('54 件') })
    });
    const middle = {
      ...item('model', 'settled'),
      parentItemId: assigned.itemId,
      payload: { runId: 'child', kind: 'model', memberMessage: '已核对冻结量' }
    };
    const sibling = {
      ...middle,
      itemId: 'other',
      parentItemId: 'delegation:b',
      payload: { runId: 'sibling', memberMessage: '另一份报价' }
    };
    const items = [assigned, middle, sibling];
    const preview = { chunks: {}, streamEpoch: 'epoch', attemptId: 'attempt', runId: 'sibling' };
    const state = {
      ...initialSessionViewState,
      items: Object.fromEntries(items.map((x) => [x.itemId, x])),
      itemOrder: items.map((x) => x.itemId),
      previews: { sibling: preview }
    };
    const [member] = sessionAgentMembers(items);
    const stream = memberConversation(state, member!);
    expect(stream.itemOrder).toEqual([
      assigned.itemId + '/assignment',
      middle.itemId,
      middle.itemId + '/reply',
      assigned.itemId + '/reply'
    ]);
    expect(stream.previews).toEqual({});
    expect(
      memberConversation(state, { ...member!, state: 'invalid' }).items[assigned.itemId + '/reply']
    ).toBeUndefined();
    expect(coordinatorView(state, [member!]).items).toEqual({ other: sibling });
  });
  it('recovers an older member from its own model call and deduplicates repeated updates', () => {
    const old = item('a', 'dispatched', { participantKind: undefined, childRunId: 'child' });
    expect(sessionAgentMembers([old])).toEqual([]);
    const call = {
      ...old,
      itemId: 'model',
      payload: {
        kind: 'model',
        runId: 'child',
        status: 'running',
        agentProfile: { name: '核算员' }
      }
    };
    expect(sessionAgentMembers([old, call, old]).map((m) => m.name)).toEqual(['核算员']);
    expect(sessionAgentMembers([old, call])[0]?.state).toBe('running');
  });
  it('uses the host-selected result call even when an earlier reply has identical text', () => {
    const member = item('price', 'settled', {
      childRunId: 'c',
      memberResultItemId: 'message:c:last',
      answeringInputSeq: 6,
      detail: JSON.stringify({ result: JSON.stringify('107') })
    });
    const calls = ['first', 'last'].map((id) => ({
      ...member,
      itemId: 'native-call:c:' + id,
      parentItemId: member.itemId,
      payload: { kind: 'model', callId: id, runId: 'c', memberMessage: '107' }
    }));
    const rows = [member, ...calls];
    const state = {
      ...initialSessionViewState,
      items: Object.fromEntries(rows.map((row) => [row.itemId, row])),
      itemOrder: rows.map((row) => row.itemId)
    };
    const stream = memberConversation(state, sessionAgentMembers(rows)[0]!);
    expect(stream.items[member.itemId + '/assignment']?.process?.inputSeq).toBe(6);
    expect(stream.items['native-call:c:first/reply']?.process?.role).toBe('progress');
    expect(stream.items['native-call:c:last/reply']).toBeUndefined();
    expect(stream.items[member.itemId + '/reply']?.payload).toMatchObject({
      text: '107',
      phase: 'final_answer'
    });
  });
});

it('keeps a join after both prerequisites and only connects the tasks present in the view', async () => {
  const { taskLayout } = await import('./TaskDependencyGraph');
  const tasks = collaborationActivities([
    item('join', 'pending', { waitFor: ['a', 'b', 'missing', 'a'] }),
    item('b', 'waiting_question', { waitFor: ['start'] }),
    item('start', 'settled'),
    item('a', 'settled', { waitFor: ['start'] })
  ]);
  const { columns, edges } = taskLayout(tasks);
  expect(columns.map((group) => group.map((task) => task.id))).toEqual([
    ['start'],
    ['b', 'a'],
    ['join']
  ]);
  expect(edges.map((edge) => [edge.source, edge.target])).toEqual([
    ['a', 'join'],
    ['b', 'join'],
    ['start', 'b'],
    ['start', 'a']
  ]);
});
it('opens task details from a graph node and preserves the recorded failure on the list', async () => {
  render(
    <CollaborationTasks
      items={[
        item('a', 'settled'),
        item('b', 'failed', { waitFor: ['a', 'unloaded'], failure: { message: '缺少归还记录' } })
      ]}
    />
  );
  fireEvent.click(screen.getByText(/协作活动 · 已载入/));
  fireEvent.click(screen.getByRole('tab', { name: '依赖图' }));
  // jsdom does not measure the canvas. Actual viewport sizing and focus are exercised in the browser.
  const graph = await screen.findByRole('region', { name: '任务依赖图' });
  const node = (await within(graph).findByText('任务 b')).closest('button')!;
  fireEvent.click(node);
  expect(screen.getByRole('region', { name: '任务详情' }).textContent).toContain('缺少归还记录');
  expect(screen.getByRole('region', { name: '任务详情' }).textContent).toContain(
    '任务 a；未载入的任务'
  );
  expect(screen.getByText('部分依赖任务不在当前视图中。')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '任务列表' }));
  expect(screen.getByText('任务 b · 失败')).toBeTruthy();
});
