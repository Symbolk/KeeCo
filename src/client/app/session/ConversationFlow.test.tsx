import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { withSessionProcess } from '@keeco/session/process-projection';
import type { SessionItemView, SessionProcess } from '@keeco/contracts';
import SessionTimeline from './SessionTimeline';
import { assembleSessionConversation, presentationEntries } from './timelinePresentation';
import {
  initialSessionViewState,
  sessionViewReducer,
  type SessionViewState
} from './sessionReducer';

const checkpoint = (
  id: string,
  status: SessionProcess['status'],
  extra: Partial<SessionProcess> = {}
): SessionItemView =>
  withSessionProcess({
    itemId: id,
    sessionId: 'session',
    kind: 'notice',
    parentItemId: null,
    revision: 1,
    throughCursor: '1',
    audience: 'members',
    payload: {
      lastEventType: 'process.updated',
      process: {
        version: 1,
        kind: 'review',
        role: 'progress',
        title: '核对资料',
        status,
        runId: 'run',
        startedAt: '2026-11-12T12:00:00Z',
        ...extra
      }
    }
  });
const state = (...items: SessionItemView[]): SessionViewState => ({
  ...initialSessionViewState,
  status: 'ready',
  connection: 'live',
  previews: {},
  inputs: [],
  items: Object.fromEntries(items.map((item) => [item.itemId, item])),
  itemOrder: items.map((item) => item.itemId)
});

describe('shared conversation projections', () => {
  it('uses the exact producer result reference even if another message repeats the same text', () => {
    const answer = {
      ...checkpoint('answer', 'succeeded'),
      kind: 'agent_message' as const,
      payload: { text: '相同文字' },
      process: { ...checkpoint('answer', 'succeeded').process!, kind: 'assistant' }
    };
    const repeat = { ...answer, itemId: 'repeat' };
    const finish = checkpoint('finish', 'succeeded', {
      kind: 'run',
      role: 'control',
      resultItemId: 'answer'
    });
    const snapshot = state(answer, repeat, finish);
    const turn = presentationEntries(snapshot).find((entry) => entry.kind === 'turn');
    expect(turn?.kind === 'turn' && turn.answer?.kind === 'item' && turn.answer.item.itemId).toBe(
      'answer'
    );
    expect(
      turn?.kind === 'turn' &&
        turn.process?.entries.map((entry) => entry.kind === 'item' && entry.item.itemId)
    ).toEqual(['repeat']);
    const noReference = state(answer, repeat);
    expect(
      presentationEntries(noReference).find((entry) => entry.kind === 'turn' && entry.answer)
    ).toBeUndefined();
  });

  it('shows conversation content without exposing a separate trajectory page', () => {
    const pending = checkpoint('review', 'waiting', { summary: '等待确认数据范围' });
    const props = { draft: false, onSurfaceApplied: vi.fn() };
    const view = render(<SessionTimeline {...props} state={state(pending)} />);
    expect(screen.getByText('等待确认数据范围')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '对话' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '轨迹' })).toBeNull();
    expect(screen.queryByRole('region', { name: '执行轨迹' })).toBeNull();
    const completed = checkpoint('review', 'succeeded', {
      summary: '已核验 3 份资料',
      endedAt: '2026-11-12T12:00:03Z'
    });
    view.rerender(<SessionTimeline {...props} state={state(completed)} />);
    expect(screen.queryByRole('region', { name: '执行轨迹' })).toBeNull();
  });

  it('falls back to persisted content on definition unload and explains restart-required outcomes', () => {
    const snapshot = state(
      checkpoint('plugin', 'succeeded', {
        kind: 'assembly',
        title: '装配应用能力',
        outcome: 'restart-required',
        nextStep: '重启应用后使用新版本。'
      })
    );
    const props = { draft: false, onSurfaceApplied: vi.fn(), state: snapshot };
    const view = render(
      <SessionTimeline
        {...props}
        processDefinitions={[{ kind: 'assembly', present: () => ({ title: '准备数据应用' }) }]}
      />
    );
    expect(screen.getByText('准备数据应用')).toBeTruthy();
    expect(screen.getByText('配置已保存，重启后生效。')).toBeTruthy();
    view.rerender(<SessionTimeline {...props} processDefinitions={[]} />);
    expect(
      within(view.container.querySelector('.sess-process-node')!).getByText('装配应用能力')
    ).toBeTruthy();
    expect(screen.queryByText('准备数据应用')).toBeNull();
    expect(screen.getByText('重启应用后使用新版本。')).toBeTruthy();
  });

  it('completes a producer-owned operation without inventing a Run', () => {
    const done = checkpoint('assembly', 'succeeded', {
      groupId: 'installation-change',
      endedAt: '2026-11-12T12:00:03Z'
    });
    delete done.process!.runId;
    const turn = presentationEntries(state(done)).find((entry) => entry.kind === 'turn');
    expect(turn?.kind === 'turn' && turn.process).toMatchObject({
      settled: true,
      running: false,
      outcome: 'succeeded',
      duration: '3 秒'
    });
    expect(turn?.kind === 'turn' && turn.runIds).toEqual([]);
  });

  it('retains cached nodes when the host recomposes an unchanged definition array', () => {
    const present = vi.fn(() => ({ title: '业务核验' }));
    const definition = { kind: 'review', present };
    const props = {
      draft: false,
      onSurfaceApplied: vi.fn(),
      state: state(checkpoint('review', 'waiting'))
    };
    const view = render(<SessionTimeline {...props} processDefinitions={[definition]} />);
    view.rerender(<SessionTimeline {...props} processDefinitions={[definition]} />);
    expect(present).toHaveBeenCalledTimes(1);
  });

  it('uses the same item identity for a streamed reply and its durable checkpoint', () => {
    const live = state();
    live.previews.reply = {
      runId: 'run',
      streamEpoch: 'epoch',
      attemptId: 'attempt',
      chunks: { 0: '准备完成' }
    };
    const first = assembleSessionConversation(live);
    expect(first.nodes.map((node) => [node.key, node.transient])).toEqual([['reply', true]]);
    const committed = sessionViewReducer(live, {
      type: 'itemsLoaded',
      items: [checkpoint('reply', 'succeeded', { role: 'answer' })]
    });
    expect(
      assembleSessionConversation(committed).nodes.map((node) => [node.key, node.transient])
    ).toEqual([['reply', false]]);
    const revoked = sessionViewReducer(committed, { type: 'connection', value: 'revoked' });
    expect(assembleSessionConversation(revoked).nodes).toEqual([]);
  });
});
