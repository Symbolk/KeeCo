import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@keeco/shared/api';
import { CollaborationExecutionFeedback } from './CollaborationExecutionFeedback';

afterEach(cleanup);

function run(): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    status: 'running',
    strategy: 'supervisor',
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行中',
      detail: '',
      activity: '',
      tone: 'running',
      allowedActions: ['cancel']
    },
    goal: { id: 'goal-1', title: '核验资料', outcome: '', successCriteria: [] },
    steps: [
      {
        id: 'search-1',
        role: 'delegate',
        status: 'failed',
        agentName: '检索助手',
        attempt: 1,
        dependsOn: [],
        failure: { code: 'preparation_failed', message: '所选插件暂时无法用于执行。' }
      }
    ],
    usage: { tokens: 0, costMicros: 0, maxTokens: 0, maxCostMicros: 0, handoffs: 0, replans: 0 },
    createdAt: '2026-09-06T00:00:00Z',
    updatedAt: '2026-09-06T00:00:00Z'
  };
}

describe('CollaborationExecutionFeedback', () => {
  it('keeps an unfinished result visible after a condition is satisfied and reads succeed', () => {
    const value = run();
    value.status = 'partial';
    value.steps = [];
    value.presentation.lifecycle = 'terminal';
    value.result = { outcome: 'blocked', completeness: 'degraded', attachments: [] };
    value.updatedAt = '2026-09-10T06:37:11Z';
    value.eventWaits = [
      {
        id: 'wait-1',
        matterId: 'matter-1',
        objectType: 'document_version',
        objectRef: 'doc-1',
        expectedCondition: 'v6',
        state: 'satisfied',
        label: '等待条件已满足',
        detail: '已收到 v6',
        startedAt: value.createdAt,
        completedAt: value.updatedAt
      }
    ];
    const { rerender } = render(<CollaborationExecutionFeedback run={value} />);
    const notice = screen.getByLabelText('任务未完成');
    expect(notice.textContent).toContain('本轮尚未完成');
    expect(notice.querySelector('time')?.dateTime).toBe(value.updatedAt);
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    rerender(<CollaborationExecutionFeedback run={value} history />);
    expect(screen.getByLabelText('任务未完成').querySelector('time')?.dateTime).toBe(
      value.updatedAt
    );
    rerender(<CollaborationExecutionFeedback run={value} hasResult />);
    expect(screen.queryByLabelText('任务未完成')).toBeNull();
    value.status = 'succeeded';
    rerender(<CollaborationExecutionFeedback run={value} />);
    expect(screen.queryByLabelText('任务未完成')).toBeNull();
  });

  it('opens plugin repair when availability changes after admission', () => {
    const value = run();
    value.status = 'failed';
    value.presentation.lifecycle = 'terminal';
    value.steps = [];
    value.failure = {
      code: 'collaboration_plugins_unavailable',
      stage: 'planning',
      message: '请调整插件后重新发送。输入和附件已保留',
      retryable: false,
      occurredAt: value.updatedAt
    };
    render(<CollaborationExecutionFeedback run={value} onOpenPlugins={open} />);
    fireEvent.click(screen.getByRole('button', { name: '调整插件' }));
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();
  });
  it('keeps internal attempt failures in the trace while execution continues', () => {
    const value = run();
    value.steps.push({
      ...value.steps[0]!,
      id: 'search-2',
      attempt: 2,
      status: 'running',
      failure: undefined
    });
    const { rerender } = render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.getByLabelText('执行进展').textContent).toContain('任务仍在进行');
    expect(screen.queryByLabelText('执行遇到问题')).toBeNull();
    expect(screen.queryByText('所选插件暂时无法用于执行。')).toBeNull();

    value.status = 'partial';
    value.presentation.lifecycle = 'terminal';
    value.steps[1]!.status = 'failed';
    value.steps[1]!.failure = value.steps[0]!.failure;
    rerender(<CollaborationExecutionFeedback run={value} />);
    expect(screen.queryByLabelText('执行进展')).toBeNull();
    expect(screen.getByLabelText('执行遇到问题').textContent).toBe('所选插件暂时无法用于执行。');
    expect(value.steps[0]!.status).toBe('failed');
  });

  it('presents a human rejection as a decision rather than a configuration failure', () => {
    const value = run();
    value.status = 'partial';
    value.presentation.lifecycle = 'terminal';
    value.steps[0]!.failure = { code: 'operation_approval_rejected', message: '调用未获批准' };
    render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.getByLabelText('授权决定').textContent).toContain(
      '你已拒绝授权，待批准操作未执行'
    );
    expect(screen.queryByLabelText('执行遇到问题')).toBeNull();
  });
  it('does not repeat the terminal state in a separate generic outcome box', () => {
    const value = run();
    value.status = 'partial';
    value.presentation.lifecycle = 'terminal';
    value.presentation.label = '本轮执行部分完成';
    value.presentation.detail = '仍有验收条件未满足，请核对调用记录后继续。';
    value.steps[0]!.status = 'succeeded';
    value.steps[0]!.failure = undefined;
    const { rerender } = render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.queryByLabelText('执行结果')).toBeNull();
    expect(screen.queryByText('本轮执行部分完成')).toBeNull();
    rerender(<CollaborationExecutionFeedback run={value} hasResult />);
    expect(screen.queryByLabelText('执行结果')).toBeNull();
  });

  it('does not present a recovered and successful run as a current failure', () => {
    const value = run();
    value.status = 'succeeded';
    value.presentation.lifecycle = 'terminal';
    render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.queryByLabelText('执行遇到问题')).toBeNull();
  });
  it('keeps an admission failure visible before any model output or tool receipt exists', () => {
    const value = run();
    value.status = 'failed';
    value.presentation.lifecycle = 'terminal';
    render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain(
      '所选插件暂时无法用于执行。'
    );
    expect(screen.queryByRole('region', { name: '助手回复' })).toBeNull();
    expect(screen.queryByText('工具调用')).toBeNull();
  });

  it('groups repeated failures without a trace entry point', () => {
    const value = run();
    value.status = 'partial';
    value.presentation.lifecycle = 'terminal';
    value.steps.push({ ...value.steps[0]!, id: 'search-2', attempt: 2 });
    render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '查看执行记录' })).toBeNull();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
  });

  it('shows startup only until real output arrives and never for a historical run', () => {
    const value = run();
    value.steps[0]!.status = 'running';
    value.steps[0]!.failure = undefined;
    const { rerender } = render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.getByLabelText('执行进展').textContent).toContain('正在启动 检索助手');
    rerender(<CollaborationExecutionFeedback run={value} history />);
    expect(screen.queryByLabelText('执行进展')).toBeNull();
    value.steps[0]!.outputDeltas = [
      { kind: 'message', text: '正在核验来源', turn: 1, sequence: 1, createdAt: value.createdAt }
    ];
    rerender(<CollaborationExecutionFeedback run={value} />);
    expect(screen.queryByLabelText('执行进展')).toBeNull();
  });

  it.each([
    ['queued', 'active'],
    ['waiting_input', 'waiting'],
    ['waiting_approval', 'waiting'],
    ['pausing', 'active'],
    ['paused', 'waiting'],
    ['interrupting', 'active'],
    ['cancelling', 'active'],
    ['cancelled', 'terminal'],
    ['interrupted', 'terminal']
  ] as const)(
    'does not turn an earlier step failure into a run failure while %s',
    (status, lifecycle) => {
      const value = run();
      value.status = status;
      value.presentation.lifecycle = lifecycle;
      if (status === 'queued') {
        value.retry = { attempt: 2, maxAttempts: 3, nextAttemptAt: '2026-09-06T00:00:05Z' };
      }
      render(<CollaborationExecutionFeedback run={value} />);
      expect(screen.queryByLabelText('执行遇到问题')).toBeNull();
      expect(screen.queryByText('所选插件暂时无法用于执行。')).toBeNull();
    }
  );

  it('retains terminal failure feedback when no step was admitted', () => {
    const value = run();
    value.steps = [];
    value.status = 'failed';
    value.presentation.lifecycle = 'terminal';
    value.failure = {
      code: 'planning_failed',
      stage: 'planning',
      message: '暂时无法完成规划',
      retryable: true,
      occurredAt: value.updatedAt
    };
    render(<CollaborationExecutionFeedback run={value} history />);
    expect(screen.queryByText('本轮未能完成')).toBeNull();
    expect(screen.getByText('暂时无法完成规划')).toBeTruthy();
  });

  it.each([false, true])(
    'shows only the recorded error text without a timestamp (history=%s)',
    (history) => {
      const value = run();
      value.steps = [];
      value.status = 'failed';
      value.presentation.lifecycle = 'terminal';
      value.failure = {
        code: 'schedule_recovery_exhausted',
        stage: 'execution',
        message: '尝试恢复后，本轮仍未能完成。已保留你的输入和已有回复，可以稍后继续',
        retryable: true,
        occurredAt: '2026-09-10T15:03:56Z'
      };
      const { rerender } = render(<CollaborationExecutionFeedback run={value} history={history} />);
      const notice = screen.getByLabelText('执行遇到问题');
      expect(notice.textContent).toBe(value.failure.message);
      expect(notice.querySelector('time')).toBeNull();
      expect(notice.textContent).not.toContain('schedule_recovery_exhausted');
      value.updatedAt = '2026-09-10T15:04:30Z';
      rerender(<CollaborationExecutionFeedback run={value} history={history} />);
      expect(notice.textContent).toBe(value.failure.message);
      expect(notice.querySelector('time')).toBeNull();
    }
  );

  it('exposes a host tool failure without a trace entry point', () => {
    const value = run();
    value.steps = [];
    value.status = 'partial';
    value.presentation.lifecycle = 'terminal';
    value.activities = [1, 2].map((sequence) => ({
      activityId: `failed-${sequence}`,
      sequence,
      scope: 'run',
      kind: 'tool',
      status: 'failed',
      subject: 'KeeCo-Office',
      operation: 'tool_f015345679abcdef_inspect',
      output: { error: 'target_missing', message: 'private provider diagnostics' }
    }));
    const { rerender } = render(<CollaborationExecutionFeedback run={value} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain(
      'KeeCo-Office：阅读，目标不存在'
    );
    expect(screen.queryByText('private provider diagnostics')).toBeNull();
    expect(screen.queryByRole('region', { name: '助手回复' })).toBeNull();
    expect(screen.queryByRole('button', { name: '查看执行记录' })).toBeNull();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    rerender(<CollaborationExecutionFeedback run={value} hasResult />);
    expect(screen.queryByLabelText('执行遇到问题')).toBeNull();
    value.activities.push({
      ...value.activities[0]!,
      activityId: 'recovered',
      sequence: 3,
      status: 'succeeded'
    });
    rerender(<CollaborationExecutionFeedback run={value} />);
    expect(screen.queryByLabelText('执行遇到问题')).toBeNull();
  });
});
