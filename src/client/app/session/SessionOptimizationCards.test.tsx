import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SessionOptimizationView } from '@keeco/contracts';
import { SessionOptimizationCards } from './SessionOptimizationCards';
afterEach(cleanup);
const job: SessionOptimizationView = {
  id: 'server-job',
  kind: 'skill',
  version: 1,
  state: 'ready',
  origin: { requirement: '优化' },
  budget: { maxIterations: 2, maxModelCalls: 50, maxTokens: 500000, maxWallTimeMs: 120000 },
  usage: { calls: 0, tokens: 0, reservedTokens: 0, unknownCalls: 0 },
  candidates: [],
  cancelRequested: false,
  baseline: {
    entityId: 'server-skill',
    revisionId: 'server-revision',
    digest: 'digest',
    name: '增长率技能',
    instruction: '原指令'
  },
  suite: { id: 'server-suite', digest: 'digest', developmentCount: 8, holdoutCount: 8, repeats: 1 }
};
function host(j = job) {
  return {
    jobs: [j],
    catalog: undefined,
    busyId: undefined,
    error: undefined,
    onHumanInput: vi.fn(),
    action: vi.fn(),
    decide: vi.fn(),
    createSuite: vi.fn()
  };
}
it('keeps budget approval and cancellation in the conversation', () => {
  const h = host();
  render(<SessionOptimizationCards {...h} />);
  expect(screen.getByText(/模型调用可能计费/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '开始优化' }));
  expect(h.action).toHaveBeenCalledWith(job, 'run', { expectedVersion: 1 });
  fireEvent.click(screen.getByRole('button', { name: '停止优化' }));
  expect(h.action).toHaveBeenCalledWith(job, 'cancel');
});
it('only offers adoption for measured review, never for running or insufficient evidence', () => {
  const h = host({
    ...job,
    state: 'reviewing',
    review: { id: 'review', digest: 'exact', expiresAt: '2026-10-11T00:00:00Z' }
  });
  const view = render(<SessionOptimizationCards {...h} />);
  fireEvent.click(screen.getByRole('button', { name: '确认采用到个人库' }));
  expect(h.decide).toHaveBeenCalledWith(h.jobs[0], 'adopt');
  view.rerender(<SessionOptimizationCards {...host({ ...job, state: 'running' })} />);
  expect(screen.queryByRole('button', { name: '确认采用到个人库' })).toBeNull();
  expect(screen.getByRole('button', { name: '停止优化' })).toBeTruthy();
});
it('shows both exact instruction versions and tested candidate hypothesis', () => {
  render(
    <SessionOptimizationCards
      {...host({
        ...job,
        state: 'reviewing',
        bestId: 'candidate',
        candidates: [
          {
            id: 'candidate',
            parentId: null,
            digest: 'digest2',
            instruction: '改进指令',
            hypothesis: '处理零分母'
          }
        ]
      })}
    />
  );
  expect(screen.getByText('原指令')).toBeTruthy();
  expect(screen.getByText('改进指令')).toBeTruthy();
  expect(screen.getAllByText(/处理零分母/).length).toBeGreaterThan(0);
});
