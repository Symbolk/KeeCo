import { expect, it } from 'vitest';
import type { AgendaEvent, AgendaSnapshot } from '@keeco/contracts';
import type { SessionDetail, SessionItemView } from '../session/types';
import { homeTodos, upcomingHomeAgenda } from './homeDashboardData';
it('excludes ended, cancelled and disabled events but keeps all-day dates in the local calendar', () => {
  const event = {
    sourceId: 'source',
    status: 'scheduled',
    startsAt: '2026-10-24T12:00:00Z',
    endsAt: '2026-10-24T13:00:00Z'
  };
  const snapshot = {
    sources: [{ id: 'source', enabled: true, connection: 'manual' }],
    events: [
      { ...event, id: 'upcoming' },
      { ...event, id: 'cancelled', status: 'cancelled' },
      { ...event, id: 'disabled', sourceId: 'disabled' },
      { ...event, id: 'ended', startsAt: '2026-10-23T10:00:00Z', endsAt: '2026-10-23T11:00:00Z' },
      {
        ...event,
        id: 'all-day',
        allDay: true,
        calendarDates: { start: '2026-10-24', end: '2026-10-25' }
      },
      { ...event, id: 'unknown', startsAt: null, endsAt: null }
    ]
  } as AgendaSnapshot;
  expect(
    upcomingHomeAgenda(snapshot, new Date(2026, 9, 24, 0)).map((e: AgendaEvent) => e.id)
  ).toEqual(['all-day', 'upcoming', 'unknown']);
});
it('uses authoritative pending question and permission state, and excludes stale or read-only sessions', () => {
  const detail = {
    session: { id: 'session', title: '会话', lifecycle: 'open', stopEpoch: 2 },
    role: 'owner'
  } as SessionDetail;
  const item = (itemId: string, kind: 'question' | 'call', payload: unknown) =>
    ({ itemId, sessionId: 'session', kind, throughCursor: '1', payload }) as SessionItemView;
  const items = [
    item('question', 'question', { question: '选择发布时间', status: 'open' }),
    item('stale', 'question', {
      question: '已停止',
      status: 'open',
      blocking: 'run',
      stopEpoch: 1
    }),
    item('answered', 'question', { question: '已回答', status: 'resolved', answered: true }),
    item('cancelled', 'question', { question: '已取消', status: 'cancelled' }),
    item('approval', 'call', {
      tool: 'fs.write',
      status: 'intended',
      runId: 'run',
      callId: 'call',
      approval: { status: 'pending', requestDigest: 'sha256:abc' }
    })
  ];
  expect(homeTodos(detail, items).map((todo) => todo.itemId)).toEqual(['question', 'approval']);
  expect(homeTodos({ ...detail, role: 'viewer' }, items)).toEqual([]);
  expect(
    homeTodos({ ...detail, session: { ...detail.session, lifecycle: 'archived' } }, items)
  ).toEqual([]);
});
