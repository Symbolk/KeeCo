import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BenchmarkEvaluation } from './BenchmarkEvaluation';
import { SessionCreationCards } from './SessionCreationCards';
import { SessionOptimizationCards } from './SessionOptimizationCards';
import type {
  EvaluationProgressView,
  EvaluationEvidenceView,
  SessionOptimizationView
} from '@keeco/contracts';
import { apiGet } from '@keeco/shared/api';
vi.mock('@keeco/shared/api', () => ({ apiGet: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});
const progress: EvaluationProgressView = {
  phase: 'executing',
  purpose: 'development',
  role: 'no-skill',
  completed: 1,
  total: 3,
  taskKey: 'document-task',
  repeat: 0,
  startedAt: '2026-10-13T00:00:00Z',
  updatedAt: '2026-10-13T00:00:05Z'
};
const link = {
  id: 'server-evidence',
  label: '开发评价 · 候选版本',
  score: 1,
  passed: true,
  url: '/api/v1/sessions/server-session/creations/server-job/evidence/server-evidence'
};
const receipt: EvaluationEvidenceView = {
  id: link.id,
  name: 'SkillsBench',
  purpose: 'development',
  score: 1,
  passed: true,
  digest: 'sha256:receipt',
  planDigest: 'sha256:plan',
  candidateDigest: 'sha256:candidate',
  environmentDigest: 'sha256:environment',
  plugin: 'SkillsBench',
  version: '0.1.0',
  codeDigest: 'sha256:code',
  runnerDigest: 'sha256:runner',
  integrity: 'verified',
  limitations: ['公开题目'],
  trials: [
    {
      id: 'trial',
      taskKey: 'document-task',
      repeat: 0,
      reward: 1,
      passed: true,
      latencyMs: 1200,
      totalTokens: 42,
      modelFingerprint: 'fixed-model',
      runtime: 'KeeCo',
      checks: [],
      artifacts: [{ name: 'native-result.json', digest: 'sha256:file', bytes: 500 }]
    }
  ]
};
it('updates elapsed time while running and freezes it after failure without pretending completion', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-13T00:00:05Z'));
  const { rerender } = render(<BenchmarkEvaluation progress={progress} active />);
  expect(screen.getByRole('status').textContent).toContain('正在完成测试任务');
  expect(screen.getByText(/已完成/).textContent).toContain('1/3');
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByText(/用时 7 秒/)).toBeTruthy();
  rerender(
    <BenchmarkEvaluation
      progress={{
        ...progress,
        phase: 'failed',
        stoppedAtPhase: 'verifying',
        finishedAt: '2026-10-13T00:00:06Z',
        errorCode: 'skillsbench_verifier_failed'
      }}
      active={false}
    />
  );
  act(() => vi.advanceTimersByTime(10000));
  expect(screen.getByText(/用时 6 秒/)).toBeTruthy();
  expect(screen.getByText(/检查结果时出了问题/)).toBeTruthy();
  expect(screen.getByText(/停止环节：正在检查任务结果/)).toBeTruthy();
  expect(screen.queryByText('评分达标')).toBeNull();
});
it('treats an old running snapshot as interrupted after the parent stops', () => {
  render(
    <BenchmarkEvaluation
      progress={progress}
      active={false}
      failure="optimization_interrupted_no_replay"
    />
  );
  expect(screen.getByRole('status').textContent).toContain('测试已中断');
  expect(screen.getByText(/用时 5 秒（截至中断前）/)).toBeTruthy();
});
it('loads evidence on click, shows trial checks and file digests, and handles access failure', async () => {
  vi.mocked(apiGet)
    .mockResolvedValueOnce({ evidence: receipt })
    .mockRejectedValueOnce(new Error('403'));
  render(<BenchmarkEvaluation progress={progress} evidence={[link]} active={false} />);
  expect(apiGet).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '查看测试结果' }));
  await waitFor(() => expect(screen.getByText('sha256:receipt')).toBeTruthy());
  expect(apiGet).toHaveBeenCalledWith(link.url);
  expect(screen.getByText('技术记录与原始证据').closest('details')?.open).toBe(false);
  fireEvent.click(screen.getByText('技术记录与原始证据'));
  fireEvent.click(screen.getByText(/document-task · 第 1 次/, { selector: 'summary' }));
  expect(screen.getByText(/native-result.json/)).toBeTruthy();
  expect(screen.getByText('sha256:file')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /close|关闭/i }));
  fireEvent.click(screen.getByRole('button', { name: '查看测试结果' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('证据暂不可用'));
});
it('embeds live progress and evidence in both existing conversation cards', () => {
  render(
    <SessionCreationCards
      creations={[
        {
          id: 'job',
          command: 'skill-creator',
          version: 1,
          state: 'testing',
          artifacts: [
            {
              key: 'skill',
              kind: 'skill',
              entityId: 'server-skill',
              name: '技能',
              summary: '',
              instruction: '',
              dependencies: [],
              tests: [],
              benchmark: {
                name: 'SkillsBench',
                progress,
                evidence: [link],
                evidenceIds: [link.id],
                limitations: []
              }
            }
          ]
        }
      ]}
      onDecision={vi.fn()}
    />
  );
  expect(screen.getByRole('progressbar').getAttribute('value')).toBe('1');
  expect(screen.getByRole('button', { name: '查看测试结果' })).toBeTruthy();
  cleanup();
  const job: SessionOptimizationView = {
    id: 'job',
    kind: 'skill',
    version: 1,
    state: 'running',
    origin: { requirement: '优化' },
    budget: { maxIterations: 1, maxModelCalls: 20, maxTokens: null, maxWallTimeMs: 10000 },
    usage: { calls: 1, tokens: 42, reservedTokens: 0, unknownCalls: 0 },
    candidates: [],
    cancelRequested: false,
    suite: {
      id: 'suite',
      digest: 'digest',
      developmentCount: 3,
      holdoutCount: 3,
      repeats: 1,
      benchmark: { name: 'SkillsBench', limitations: [] }
    },
    benchmarkProgress: { ...progress, phase: 'verifying', role: 'baseline' },
    benchmarkEvidence: [link]
  };
  render(
    <SessionOptimizationCards
      jobs={[job]}
      catalog={undefined}
      busyId={undefined}
      error={undefined}
      action={vi.fn()}
      decide={vi.fn()}
      onHumanInput={vi.fn()}
      createSuite={vi.fn()}
    />
  );
  expect(screen.getByRole('status').textContent).toContain('正在检查任务结果');
  expect(screen.getByText(/原来的技能/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '查看测试结果' })).toBeTruthy();
});

it('compares only results from the same plan and test round, keeping internals folded', async () => {
  vi.mocked(apiGet).mockResolvedValue({ evidence: receipt });
  const common = {
    planDigest: receipt.planDigest,
    purpose: receipt.purpose,
    totalCount: 1,
    passedCount: 1
  };
  render(
    <BenchmarkEvaluation
      active={false}
      evidence={[
        {
          ...link,
          ...common,
          id: 'different-plan',
          planDigest: 'another-plan',
          label: '不可比较的计划'
        },
        { ...link, ...common, id: 'different-round', purpose: 'final', label: '不可比较的轮次' },
        {
          ...link,
          ...common,
          id: 'control',
          label: '开发评价 · 无 Skill 对照',
          passedCount: 0,
          passed: false
        },
        { ...link, ...common }
      ]}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '查看测试结果' }));
  await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
  const rows = screen.getByRole('table').querySelectorAll('tbody tr');
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('不使用技能0 / 1');
  expect(rows[1]?.textContent).toContain('新技能1 / 1');
  expect(screen.getByText('技术记录与原始证据').closest('details')?.open).toBe(false);
  expect(screen.getByText('sha256:receipt').closest('details')?.open).toBe(false);
});
