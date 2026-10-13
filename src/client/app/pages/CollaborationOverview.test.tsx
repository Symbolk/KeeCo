import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CollaborationOverview } from './CollaborationOverview';
import type { CollaborationRunView } from '@keeco/shared/api';

afterEach(cleanup);

function props() {
  return {
    collaborators: [],
    references: [],
    focusItems: [],
    onCollaborators: vi.fn(),
    onInvite: vi.fn(),
    onMatters: vi.fn(),
    onOpenMatter: vi.fn(),
    onArtifacts: vi.fn(),
    onSources: vi.fn(),
    onPreview: vi.fn()
  };
}

it('shows linked matter facts separately from pending decisions', () => {
  const actions = props();
  const confirm = vi.fn();
  render(
    <CollaborationOverview
      {...actions}
      matters={[{ matterId: 'matter-1', title: '季度报告交付', state: 'completed' }]}
      focusItems={[
        { id: 'decision-1', kind: 'approval', title: '批准导出报告', onSelect: confirm },
        { id: 'question-1', kind: 'input', title: '补充报告受众', onSelect: vi.fn() }
      ]}
    />
  );
  expect(screen.getByText('关联事项')).toBeTruthy();
  expect(screen.getByText('待补充信息')).toBeTruthy();
  expect(screen.getByText('待授权')).toBeTruthy();
  expect(screen.getByLabelText('会话概览').firstElementChild?.textContent).toContain(
    '批准导出报告'
  );
  expect(screen.getByText('已验收 · 目标与持续记忆')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /季度报告交付/ }));
  expect(actions.onOpenMatter).toHaveBeenCalledWith('matter-1');
  expect(actions.onMatters).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '批准导出报告' }));
  expect(confirm).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '查看事项' }));
  expect(actions.onMatters).toHaveBeenCalledOnce();
});

it('does not present unreadable matters as an empty collaboration', () => {
  render(<CollaborationOverview {...props()} mattersError />);
  expect(screen.getByText('事项暂时无法读取')).toBeTruthy();
  expect(screen.queryByText(/需要持续跟进时/)).toBeNull();
  expect(screen.queryByText('需要你确认')).toBeNull();
});

it('identifies the task being reviewed and keeps process and artifact actions in that context', () => {
  const actions = props();
  const run: CollaborationRunView = {
    runId: 'reviewed-run',
    collaborationId: 'collaboration-1',
    status: 'succeeded',
    strategy: 'supervisor',
    steps: [],
    goal: { id: 'goal', title: '整理并核验季度报告', outcome: '', successCriteria: [] },
    presentation: {
      lifecycle: 'terminal',
      stage: 3,
      label: '已完成',
      detail: '',
      activity: '',
      tone: 'success',
      allowedActions: []
    },
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-06T00:00:00Z',
    updatedAt: '2026-09-06T00:01:00Z'
  };
  render(<CollaborationOverview {...actions} run={run} runScopeLabel="回看任务" />);
  expect(screen.getByText('回看任务')).toBeTruthy();
  expect(screen.getByTitle('整理并核验季度报告')).toBeTruthy();
  expect(screen.getByText('本任务产物')).toBeTruthy();
  expect(screen.getByLabelText('任务已交付')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
});
