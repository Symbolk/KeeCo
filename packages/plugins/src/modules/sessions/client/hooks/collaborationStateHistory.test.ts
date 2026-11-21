import { describe, expect, it } from 'vitest';
import type {
  CollaborationRunHistoryItemView,
  CollaborationStateView
} from '@keeco/shared/api/types';
import { mergeCollaborationStateHistory } from './collaborationStateHistory';

function run(runId: string, at: string, answer = runId): CollaborationRunHistoryItemView {
  return {
    runId,
    collaborationId: 'history',
    goal: { id: runId, title: runId, outcome: answer, successCriteria: [] },
    status: 'succeeded',
    presentation: {
      lifecycle: 'terminal',
      stage: 4,
      label: '已完成',
      detail: '',
      activity: '',
      tone: 'success',
      allowedActions: []
    },
    strategy: 'supervisor',
    steps: [],
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: at,
    updatedAt: at,
    message: runId,
    result: { answer }
  };
}
function state(runs: CollaborationRunHistoryItemView[], hasMoreRuns = true) {
  return {
    collaborationId: 'history',
    title: '当前协作',
    runs,
    hasMoreRuns,
    nextRunCursor: hasMoreRuns ? { createdAt: runs[0].createdAt, runId: runs[0].runId } : undefined
  } as CollaborationStateView;
}

describe('loaded collaboration history', () => {
  it('keeps loaded earlier pages and newer receipts through latest-page refreshes', () => {
    const old = run('old', '2026-09-10T01:00:00Z');
    const current = run('current', '2026-09-10T02:00:00.123456Z');
    const initial = state([current]);
    const loaded = mergeCollaborationStateHistory(initial, state([old], false), true);
    const resolved = {
      ...current,
      updatedAt: '2026-09-10T02:01:00Z',
      result: { answer: '已提交的信息' }
    };
    loaded.runs[1] = resolved;
    const latest = run('latest', '2026-09-10T03:00:00Z');
    const refreshed = mergeCollaborationStateHistory(loaded, state([current, latest]));
    expect(refreshed.runs).toEqual([old, resolved, latest]);
    expect(refreshed.hasMoreRuns).toBe(false);
    expect(refreshed.nextRunCursor).toBeUndefined();
  });

  it('preserves exact same-millisecond ordering and never combines different collaborations', () => {
    const earlier = run('z', '2026-09-10T01:00:00.1Z');
    const later = run('a', '2026-09-10T01:00:00.100001Z');
    expect(mergeCollaborationStateHistory(state([later]), state([earlier]), true).runs).toEqual([
      earlier,
      later
    ]);
    const other = { ...state([earlier]), collaborationId: 'other' };
    expect(mergeCollaborationStateHistory(state([later]), other)).toEqual(other);
  });
});
