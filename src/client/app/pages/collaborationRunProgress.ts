import type { CollaborationRunPlanningProgress } from '@keeco/shared/api/types/collaborationRuntime';
import type { CollaborationRunStepView, CollaborationRunView } from '@keeco/shared/api';

export interface RunProgressStage {
  key: string;
  label: string;
  className: string;
}

const STEP_ROLE_LABELS: Record<CollaborationRunStepView['role'], string> = {
  delegate: '执行',
  review: '复核',
  synthesize: '汇总'
};

const PLANNING_PHASE_LABELS: Record<CollaborationRunPlanningProgress['phase'], string> = {
  analyzing: '理解需求',
  admitting: '提交请求',
  preparing: '准备智能体',
  planned: '已规划',
  responding: '生成回复'
};

const DEFAULT_PRESENTATION = {
  lifecycle: 'active' as const,
  stage: 0,
  label: '执行准备中',
  detail: '正在提交请求',
  activity: '正在提交请求…',
  tone: 'running'
};

export function runPresentationStatus(run?: CollaborationRunView) {
  return run?.presentation ?? DEFAULT_PRESENTATION;
}

export function runDurationShouldTick(run?: CollaborationRunView): boolean {
  if (!run || run.presentation.lifecycle === 'terminal' || run.status === 'paused') {
    return false;
  }
  return Number.isFinite(Date.parse(run.createdAt));
}

export function runElapsedMs(
  run: CollaborationRunView | undefined,
  nowMs: number
): number | undefined {
  if (!run) return undefined;
  const startedAt = Date.parse(run.createdAt);
  if (!Number.isFinite(startedAt)) return undefined;
  const pausedMs = Math.max(0, run.totalPausedMillis ?? 0);
  const endedAt = runEndMs(run, nowMs);
  if (endedAt === undefined || endedAt < startedAt) return undefined;
  return Math.max(0, endedAt - startedAt - pausedMs);
}

export function formatRunDuration(elapsedMs: number): string {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `已处理 ${hours}小时 ${minutes}分钟 ${seconds}秒`;
  if (minutes > 0) return `已处理 ${minutes}分钟 ${seconds}秒`;
  return `已处理 ${seconds}秒`;
}

export function runDurationLabel(run: CollaborationRunView | undefined, nowMs: number): string {
  if (!run) return '正在准备执行';
  const elapsedMs = runElapsedMs(run, nowMs);
  if (elapsedMs === undefined) return '执行时间暂不可用';
  return formatRunDuration(elapsedMs);
}

export function runProgressStages(
  run: CollaborationRunView | undefined,
  options: {
    planningProgress?: CollaborationRunPlanningProgress[];
    running?: boolean;
  } = {}
): RunProgressStage[] {
  if (run?.steps.length) {
    return run.steps.map((step) => ({
      key: step.id,
      label: stepStageLabel(step),
      className: stepStageClass(step.status)
    }));
  }

  const planningStages = stagesFromPlanningProgress(run, options.planningProgress ?? []);
  if (planningStages.length) return planningStages;
  return stagesFromRunStatus(run, options.running === true);
}

function runEndMs(run: CollaborationRunView, nowMs: number): number | undefined {
  if (run.presentation.lifecycle === 'terminal') {
    const updatedAt = Date.parse(run.updatedAt);
    return Number.isFinite(updatedAt) ? updatedAt : undefined;
  }
  if (run.status === 'paused') {
    const pausedAt = Date.parse(run.pausedAt ?? run.updatedAt);
    return Number.isFinite(pausedAt) ? pausedAt : nowMs;
  }
  return nowMs;
}

function stepStageLabel(step: CollaborationRunStepView): string {
  const name = step.agentName.trim();
  return name || STEP_ROLE_LABELS[step.role];
}

function stepStageClass(status: CollaborationRunStepView['status']): string {
  if (status === 'succeeded') return 'is-done';
  if (status === 'running') return 'is-active';
  if (status === 'failed') return 'is-failed';
  if (status === 'cancelled' || status === 'skipped') return 'is-cancelled';
  return '';
}

function stagesFromPlanningProgress(
  run: CollaborationRunView | undefined,
  planningProgress: CollaborationRunPlanningProgress[]
): RunProgressStage[] {
  const scoped = planningProgress.filter(
    (progress) => !progress.runId || !run || progress.runId === run.runId
  );
  const phases: CollaborationRunPlanningProgress['phase'][] = [];
  for (const progress of scoped) {
    if (!phases.includes(progress.phase)) phases.push(progress.phase);
  }
  if (!phases.length) return [];

  const planningActive = !run || run.status === 'received' || run.status === 'planning';
  const failed = run?.status === 'failed' && run.failure?.stage === 'planning';
  return phases.map((phase, index) => {
    const last = index === phases.length - 1;
    let className = 'is-done';
    let label = PLANNING_PHASE_LABELS[phase];
    if (failed && last) {
      className = 'is-failed';
      if (phase !== 'planned') label = '规划失败';
    } else if (last && planningActive) {
      className = 'is-active';
    }
    return { key: `planning:${phase}`, label, className };
  });
}

function stagesFromRunStatus(
  run: CollaborationRunView | undefined,
  running: boolean
): RunProgressStage[] {
  if (!run) {
    return running ? [{ key: 'admitting', label: '提交请求', className: 'is-active' }] : [];
  }

  const understood: RunProgressStage = {
    key: 'understood',
    label: '理解需求',
    className: 'is-done'
  };

  if (run.status === 'received' || run.status === 'planning') {
    return [{ key: 'understood', label: '理解需求', className: 'is-active' }];
  }
  if (run.status === 'queued') {
    return [understood, { key: 'planned', label: '已规划', className: 'is-active' }];
  }
  if (run.status === 'waiting_approval') {
    return [
      understood,
      { key: 'planned', label: '已规划', className: 'is-done' },
      { key: 'approval', label: '等待审批', className: 'is-active' }
    ];
  }
  if (run.status === 'failed' && run.failure?.stage === 'planning') {
    return [understood, { key: 'planning-failed', label: '规划失败', className: 'is-failed' }];
  }
  if (run.presentation.lifecycle === 'terminal') {
    const label =
      run.status === 'succeeded'
        ? '已完成'
        : run.status === 'partial'
          ? '部分完成'
          : run.status === 'failed'
            ? '执行失败'
            : '已停止';
    const className =
      run.status === 'succeeded'
        ? 'is-done'
        : run.status === 'partial'
          ? 'is-partial'
          : run.status === 'failed'
            ? 'is-failed'
            : 'is-cancelled';
    return [understood, { key: 'terminal', label, className }];
  }
  return [
    understood,
    { key: 'executing', label: run.presentation.label || '执行中', className: 'is-active' }
  ];
}
