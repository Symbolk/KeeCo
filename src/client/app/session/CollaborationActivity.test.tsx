import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import CollaborationActivity, { collaborationActivities } from './CollaborationActivity';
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
    title: `任务 ${id}`,
    delegationState: state,
    ...extra
  }
});
describe('collaboration activity', () => {
  it('does not infer activities from prose or generic tool calls', () => {
    render(
      <CollaborationActivity
        items={[
          {
            ...item('a', 'settled'),
            kind: 'agent_message',
            payload: { text: 'all tasks complete' }
          }
        ]}
      />
    );
    expect(screen.queryByLabelText('协作活动')).toBeNull();
  });
  it('distinguishes completion, waiting, failure and invalid results and explains partial history', () => {
    render(
      <CollaborationActivity
        hasOlder
        items={[
          item('a', 'settled', { resultValid: true }),
          item('b', 'waiting_question', { waitFor: ['a', 'missing'], childRunId: 'child-run' }),
          item('c', 'failed', { failure: { message: '读取失败' } }),
          item('d', 'settled', { resultValid: false }),
          item('e', 'canceled')
        ]}
      />
    );
    fireEvent.click(screen.getByText('协作活动 · 已载入 5 项 · 完成 1 项 · 待关注 3 项'));
    expect(screen.getByText('任务 b · 等待答复')).toBeTruthy();
    expect(screen.getByText('任务 e · 已停止')).toBeTruthy();
    expect(screen.getByText(/仅统计已载入/)).toBeTruthy();
    fireEvent.click(screen.getByText('任务 b · 等待答复'));
    expect(screen.getByText('依赖任务：任务 a；未载入的任务')).toBeTruthy();
    expect(screen.getByText('执行记录：child-run')).toBeTruthy();
    fireEvent.click(screen.getByText('任务 c · 失败'));
    expect(screen.getByText('读取失败')).toBeTruthy();
  });
  it('replaces a task update without inflating counts and preserves nested run relationships', () => {
    expect(
      collaborationActivities([
        item('a', 'dispatched'),
        item('a', 'settled', { childRunId: 'child', parentRunId: 'parent' })
      ])
    ).toEqual([
      {
        id: 'a',
        title: '任务 a',
        state: 'settled',
        waits: [],
        runId: 'child',
        parentRunId: 'parent'
      }
    ]);
  });
});
