import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectExecutionReview } from './ProjectExecutionReview';
import { getProjectExecutions } from '../session/projectApi';
vi.mock('../session/projectApi', () => ({ getProjectExecutions: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('distinguishes successful commands against old source from current validation', async () => {
  vi.mocked(getProjectExecutions).mockResolvedValue({
    sourceDigest: 'current',
    executionPolicy: '断网执行',
    executions: [
      {
        id: 'receipt',
        projectId: 'project',
        sessionId: 'session',
        command: ['node', '--test'],
        cwd: '',
        sourceDigest: 'old',
        sourceCurrent: false,
        excluded: ['.env'],
        status: 'completed',
        startedAt: '2026-10-21T00:00:00Z',
        completedAt: '2026-10-21T00:00:01Z',
        result: {
          exitCode: 0,
          signal: null,
          timedOut: false,
          canceled: false,
          durationMs: 1000,
          image: 'immutable-image',
          stdout: { text: 'ok 1', totalBytes: 4, truncated: true },
          stderr: { text: '', totalBytes: 0, truncated: false }
        }
      }
    ]
  });
  render(<ProjectExecutionReview projectId="project" reload={0} />);
  expect((await screen.findByText(/源码已变化，需要重新验证/)).textContent).toContain('退出码 0');
  expect(screen.getByText('标准输出（已截断）')).toBeTruthy();
  expect(screen.getByText(/未带入执行环境/).textContent).toContain('.env');
});
it('does not hide failures behind an empty history', async () => {
  vi.mocked(getProjectExecutions).mockRejectedValue(new Error('项目授权已失效'));
  render(<ProjectExecutionReview projectId="project" reload={0} />);
  expect((await screen.findByRole('alert')).textContent).toBe('项目授权已失效');
  expect(screen.queryByText(/还没有执行记录/)).toBeNull();
});

it('keeps unknown source coverage distinct from changed source or current validation', async () => {
  vi.mocked(getProjectExecutions).mockResolvedValue({
    sourceDigest: 'current',
    executionPolicy: '断网执行',
    executions: [
      {
        id: 'legacy',
        projectId: 'project',
        sessionId: 'session',
        command: ['node', '--test'],
        cwd: '',
        sourceDigest: 'legacy-digest',
        sourceCurrent: null,
        excluded: [],
        status: 'completed',
        startedAt: '2026-10-21T00:00:00Z',
        completedAt: '2026-10-21T00:00:01Z',
        result: null
      }
    ]
  });
  render(<ProjectExecutionReview projectId="project" reload={0} />);
  await screen.findByText(/旧记录未验证完整目录，需要重新验证/);
  expect(screen.queryByText(/源码已变化|对应当前源码/)).toBeNull();
});
