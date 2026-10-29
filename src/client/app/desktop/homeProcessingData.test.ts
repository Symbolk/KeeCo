import { expect, it, vi, afterEach } from 'vitest';
import { loadHomeTodos, homeTodos, type HomeProcessingSnapshot } from './homeDashboardData';
import type { SessionDetail, SessionItemView } from '../session/types';
const api = vi.hoisted(() => ({ list: vi.fn(), detail: vi.fn(), items: vi.fn(), get: vi.fn() }));
vi.mock('../session/sessionApi', () => ({
  listSessions: api.list,
  getSessionDetail: api.detail,
  getSessionItems: api.items
}));
vi.mock('@keeco/shared/api', async (original) => ({
  ...(await original<typeof import('@keeco/shared/api')>()),
  apiGet: api.get
}));
afterEach(() => vi.resetAllMocks());
it('records each actual read and failed read without fabricating progress, and reads older item pages', async () => {
  api.list.mockResolvedValue({
    sessions: Array.from({ length: 12 }, (_, i) => ({
      id: 'session-' + i,
      title: '会话 ' + i,
      lifecycle: 'open'
    }))
  });
  api.detail.mockImplementation(async (id) => ({
    session: { id, title: id, lifecycle: 'open' },
    role: 'owner'
  }));
  api.items.mockImplementation(async (id, options) => {
    if (id === 'session-2') throw new Error('连接超时');
    if (id === 'session-0' && options.before === undefined)
      return { items: [], hasMore: true, before: 25 };
    return { items: [], hasMore: false };
  });
  const receipts: HomeProcessingSnapshot[] = [];
  const result = await loadHomeTodos(undefined, new AbortController().signal, (snapshot) =>
    receipts.push(snapshot)
  );
  expect(receipts[0]?.records.every((item) => item.status === 'waiting')).toBe(true);
  expect(
    receipts.some((snapshot) => snapshot.records.some((item) => item.status === 'reading'))
  ).toBe(true);
  expect(result.processing.records.filter((item) => item.status === 'completed')).toHaveLength(11);
  expect(result.processing.records.find((item) => item.sessionId === 'session-2')).toMatchObject({
    status: 'failed',
    summary: '连接超时',
    completedAt: expect.any(String)
  });
  expect(result.failed).toBe(1);
  expect(api.items).toHaveBeenCalledWith('session-0', expect.objectContaining({ before: 25 }));
  expect(result.processing.completedAt).toBeTruthy();
});
it('keeps schedule confirmation tied to the real pending call rather than detecting plans in prose', () => {
  const detail = {
    session: { id: 's', title: '日程安排', lifecycle: 'open' },
    role: 'owner'
  } as SessionDetail;
  const items = [
    {
      itemId: 'call-item',
      sessionId: 's',
      kind: 'call',
      throughCursor: '1',
      payload: {
        tool: 'agenda.events.create',
        status: 'intended',
        runId: 'run',
        callId: 'call',
        input: {
          title: '产品评审',
          startsAt: '2026-10-30T14:00:00+08:00',
          endsAt: '2026-10-30T15:00:00+08:00',
          text: '下周五评审'
        },
        approval: { status: 'pending', requestDigest: 'sha256:request' }
      }
    }
  ] as SessionItemView[];
  const [todo] = homeTodos(detail, items);
  expect(todo).toMatchObject({
    kind: 'schedule',
    title: '产品评审',
    approval: { runId: 'run', callId: 'call', requestDigest: 'sha256:request' },
    schedule: { destination: 'KeeCo 日程' },
    sourceQuote: '下周五评审'
  });
  items[0]!.payload = {
    ...(items[0]!.payload as object),
    approval: { status: 'approved', requestDigest: 'sha256:request' }
  };
  expect(homeTodos(detail, items)).toEqual([]);
});
it('keeps a question group and its authoritative input together without including closed questions', () => {
  const detail = {
    session: { id: 's', title: '来源', lifecycle: 'open' },
    role: 'owner',
    inputs: [{ inputSeq: 2, text: '整理完成后，发给相关同事。' }]
  } as SessionDetail;
  const items = ['first', 'second', 'closed'].map((itemId) => ({
    itemId,
    sessionId: 's',
    kind: 'question',
    throughCursor: '1',
    payload: {
      questionId: itemId,
      question: itemId,
      status: itemId === 'closed' ? 'cancelled' : 'open',
      askedByRun: 'run',
      sourceInputSeq: 2
    }
  })) as SessionItemView[];
  const todos = homeTodos(detail, items);
  expect(todos).toHaveLength(2);
  expect(todos[0]?.questions?.map((item) => item.itemId)).toEqual(['first', 'second']);
  expect(todos[0]?.sourceQuote).toBe('整理完成后，发给相关同事。');
});

it('reconciles projected approvals with owner receipts and rejects changed request digests', async () => {
  api.list.mockResolvedValue({ sessions: [{ id: 's', title: '会话', lifecycle: 'open' }] });
  api.detail.mockResolvedValue({
    session: { id: 's', title: '会话', lifecycle: 'open' },
    role: 'owner'
  });
  api.items.mockResolvedValue({
    hasMore: false,
    items: ['decided', 'changed', 'active'].map((id) => ({
      itemId: id,
      sessionId: 's',
      kind: 'call',
      throughCursor: '1',
      payload: {
        tool: 'fs.read',
        status: 'intended',
        runId: 'run',
        callId: id,
        approval: { status: 'pending', requestDigest: 'digest' }
      }
    }))
  });
  api.get.mockResolvedValue({
    approvals: [
      { callId: 'decided', requestDigest: 'digest', actionable: false },
      { callId: 'changed', requestDigest: 'new-digest', actionable: true },
      { callId: 'active', requestDigest: 'digest', actionable: true }
    ]
  });
  const result = await loadHomeTodos(undefined, new AbortController().signal);
  expect(result.todos.map((todo) => todo.itemId)).toEqual(['active']);
  expect(api.get).toHaveBeenCalledTimes(1);
  expect(api.get).toHaveBeenCalledWith('/api/v1/runs/run/approvals', expect.any(Object));
  api.get.mockRejectedValueOnce(new Error('审批状态读取失败'));
  const failed = await loadHomeTodos(undefined, new AbortController().signal);
  expect(failed.todos).toEqual([]);
  expect(failed.failed).toBe(1);
  expect(failed.processing.records[0]?.summary).toBe('审批状态读取失败');
});
