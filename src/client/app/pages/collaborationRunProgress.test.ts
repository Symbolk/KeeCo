import { describe, expect, it } from 'vitest';
import type { CollaborationRunView } from '@keeco/shared/api';
import {
  formatRunDuration,
  runDurationLabel,
  runDurationShouldTick,
  runElapsedMs,
  runProgressStages
} from './collaborationRunProgress';

const createdAt = '2026-09-01T08:00:00.000Z';
const createdAtMs = Date.parse(createdAt);

function run(overrides: Partial<CollaborationRunView> = {}): CollaborationRunView {
  return {
    collaborationId: 'collaboration-1',
    runId: 'run-1',
    goal: { id: 'goal-1', title: '推进当前任务', outcome: '', successCriteria: [] },
    status: 'running',
    presentation: {
      lifecycle: 'active',
      stage: 2,
      label: '执行进行中',
      detail: '智能体正在处理本轮请求',
      activity: '智能体正在执行…',
      tone: 'running',
      allowedActions: ['cancel']
    },
    strategy: 'supervisor',
    steps: [],
    usage: {
      tokens: 0,
      costMicros: 0,
      maxTokens: 20_000,
      maxCostMicros: 0,
      handoffs: 0,
      replans: 0
    },
    createdAt,
    updatedAt: createdAt,
    ...overrides
  };
}

describe('run duration', () => {
  it('counts from createdAt so a later client clock continues the same elapsed time', () => {
    const active = run();
    expect(runElapsedMs(active, createdAtMs + 7_000)).toBe(7_000);
    expect(runDurationLabel(active, createdAtMs + 7_000)).toBe('已处理 7秒');
    expect(runElapsedMs(active, createdAtMs + 67_000)).toBe(67_000);
    expect(runDurationLabel(active, createdAtMs + 67_000)).toBe('已处理 1分钟 7秒');
  });

  it('does not follow updatedAt while the run is still active', () => {
    const active = run({ updatedAt: '2026-09-01T08:00:02.000Z' });
    expect(runElapsedMs(active, createdAtMs + 20_000)).toBe(20_000);
    expect(runDurationShouldTick(active)).toBe(true);
  });

  it('freezes terminal duration on updatedAt so a refresh does not keep counting', () => {
    const finished = run({
      status: 'succeeded',
      presentation: {
        lifecycle: 'terminal',
        stage: 3,
        label: '本轮执行已完成',
        detail: '结果已交付',
        activity: '本轮执行已完成',
        tone: 'succeeded',
        allowedActions: []
      },
      updatedAt: '2026-09-01T08:00:12.000Z'
    });
    expect(runElapsedMs(finished, createdAtMs + 60_000)).toBe(12_000);
    expect(runDurationShouldTick(finished)).toBe(false);
  });

  it('freezes paused duration and excludes completed pause intervals', () => {
    const paused = run({
      status: 'paused',
      presentation: {
        lifecycle: 'waiting',
        stage: 2,
        label: '执行已暂停',
        detail: '可从当前位置继续执行',
        activity: '执行已暂停',
        tone: 'waiting',
        allowedActions: ['continue', 'cancel']
      },
      pausedAt: '2026-09-01T08:00:10.000Z',
      totalPausedMillis: 3_000,
      updatedAt: '2026-09-01T08:00:10.000Z'
    });
    expect(runElapsedMs(paused, createdAtMs + 40_000)).toBe(7_000);
    expect(runDurationShouldTick(paused)).toBe(false);
  });

  it('formats hours for long-running work', () => {
    expect(formatRunDuration(3_662_000)).toBe('已处理 1小时 1分钟 2秒');
  });

  it('keeps a preparing label before the server assigns createdAt', () => {
    expect(runDurationLabel(undefined, createdAtMs)).toBe('正在准备执行');
  });
});

describe('run progress stages', () => {
  it('uses the durable plan instead of a fixed four-step lifecycle', () => {
    const stages = runProgressStages(
      run({
        steps: [
          {
            id: 'research',
            role: 'delegate',
            status: 'succeeded',
            agentName: '调研智能体',
            attempt: 1,
            dependsOn: []
          },
          {
            id: 'review',
            role: 'review',
            status: 'running',
            agentName: '审阅智能体',
            attempt: 1,
            dependsOn: ['research']
          },
          {
            id: 'summary',
            role: 'synthesize',
            status: 'pending',
            agentName: '汇总智能体',
            attempt: 0,
            dependsOn: ['review']
          }
        ]
      })
    );

    expect(stages.map(({ label, className }) => ({ label, className }))).toEqual([
      { label: '调研智能体', className: 'is-done' },
      { label: '审阅智能体', className: 'is-active' },
      { label: '汇总智能体', className: '' }
    ]);
  });

  it('does not invent future execution or delivery stages while planning', () => {
    expect(runProgressStages(run({ status: 'planning' }))).toEqual([
      { key: 'understood', label: '理解需求', className: 'is-active' }
    ]);
    expect(runProgressStages(run({ status: 'queued' }))).toEqual([
      { key: 'understood', label: '理解需求', className: 'is-done' },
      { key: 'planned', label: '已规划', className: 'is-active' }
    ]);
  });

  it('shows only the planning failure when no plan was admitted', () => {
    expect(
      runProgressStages(
        run({
          status: 'failed',
          presentation: {
            lifecycle: 'terminal',
            stage: 3,
            label: '本轮执行失败',
            detail: '执行未完成，可以重试',
            activity: '本轮执行失败',
            tone: 'failed',
            allowedActions: ['retry']
          },
          failure: {
            code: 'planning_failed',
            stage: 'planning',
            message: '无法完成本轮执行规划，请稍后重试',
            retryable: true,
            occurredAt: createdAt
          }
        })
      )
    ).toEqual([
      { key: 'understood', label: '理解需求', className: 'is-done' },
      { key: 'planning-failed', label: '规划失败', className: 'is-failed' }
    ]);
  });

  it('mirrors observed planning phases before a plan exists', () => {
    expect(
      runProgressStages(undefined, {
        running: true,
        planningProgress: [
          { sequence: 1, phase: 'analyzing', message: '正在理解你的需求…' },
          { sequence: 2, phase: 'planned', message: '执行计划已建立', steps: 2 }
        ]
      })
    ).toEqual([
      { key: 'planning:analyzing', label: '理解需求', className: 'is-done' },
      { key: 'planning:planned', label: '已规划', className: 'is-active' }
    ]);
  });
});
