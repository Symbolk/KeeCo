import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectExecutionReview } from './ProjectExecutionReview';
import { getProjectExecutions } from '@keeco/plugins/builtin/projects/client/projectApi';
import type { ProjectExecutionRecord } from '@keeco/contracts';
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  getProjectExecutions: vi.fn()
}));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const runningRecord: ProjectExecutionRecord = {
  id: 'receipt',
  projectId: 'project',
  sessionId: 'session',
  command: ['node', '--test'],
  cwd: '',
  sourceDigest: 'current',
  sourceCurrent: true,
  excluded: [],
  status: 'running',
  startedAt: '2026-10-21T00:00:00Z',
  completedAt: null,
  result: null
};

it('reads older pages, retries the same cursor and returns to refreshed newer records', async () => {
  const cursor = '019a0000-0000-7000-8000-000000000001';
  const newest = { ...runningRecord, status: 'interrupted' as const, command: ['newest'] };
  const older = { ...newest, id: 'older', command: ['older'] };
  vi.mocked(getProjectExecutions)
    .mockResolvedValueOnce({
      sourceDigest: 'current',
      executionPolicy: '隔离执行',
      executions: [newest],
      nextCursor: cursor
    })
    .mockRejectedValueOnce(new Error('暂时无法读取'))
    .mockResolvedValueOnce({
      sourceDigest: 'changed',
      executionPolicy: '隔离执行',
      executions: [{ ...older, sourceCurrent: false }],
      nextCursor: null
    })
    .mockResolvedValueOnce({
      sourceDigest: 'changed',
      executionPolicy: '隔离执行',
      executions: [{ ...newest, sourceCurrent: false }],
      nextCursor: cursor
    });
  const view = render(<ProjectExecutionReview projectId="project" reload={0} />);
  await screen.findByText('"newest"');
  expect((screen.getByRole('button', { name: '较新记录' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  fireEvent.click(screen.getByRole('button', { name: '更早记录' }));
  await screen.findByRole('alert');
  expect(getProjectExecutions).toHaveBeenLastCalledWith('project', expect.any(AbortSignal), {
    before: cursor
  });
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('"older"');
  expect(screen.queryByText('"newest"')).toBeNull();
  expect(screen.getByText(/源码已变化/)).toBeTruthy();
  expect(screen.getByText('第 2 页')).toBeTruthy();
  expect((screen.getByRole('button', { name: '更早记录' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  fireEvent.click(screen.getByRole('button', { name: '较新记录' }));
  await screen.findByText('"newest"');
  expect(screen.getByText('第 1 页')).toBeTruthy();
  expect(getProjectExecutions).toHaveBeenLastCalledWith('project', expect.any(AbortSignal), {});
  vi.mocked(getProjectExecutions).mockResolvedValueOnce({
    sourceDigest: 'new-project',
    executionPolicy: '新项目',
    executions: [],
    nextCursor: null
  });
  view.rerender(<ProjectExecutionReview projectId="other" reload={0} />);
  await screen.findByText('新项目');
  expect(getProjectExecutions).toHaveBeenLastCalledWith('other', expect.any(AbortSignal), {});
});

it('refreshes a running command without overlapping requests and stops at a terminal receipt', async () => {
  vi.useFakeTimers();
  let finish!: (value: Awaited<ReturnType<typeof getProjectExecutions>>) => void;
  vi.mocked(getProjectExecutions)
    .mockResolvedValueOnce({
      sourceDigest: 'current',
      nextCursor: null,
      executionPolicy: '隔离执行',
      executions: [runningRecord]
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
  await act(async () => {
    render(<ProjectExecutionReview projectId="project" reload={0} />);
  });
  expect(screen.getByText(/执行中/)).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });
  expect(getProjectExecutions).toHaveBeenCalledTimes(2);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9000);
  });
  expect(getProjectExecutions).toHaveBeenCalledTimes(2);
  await act(async () => {
    finish({
      sourceDigest: 'current',
      nextCursor: null,
      executionPolicy: '隔离执行',
      executions: [
        { ...runningRecord, status: 'interrupted', error: '最终回执未确认；未自动重放。' }
      ]
    });
  });
  expect(screen.getByText(/已中断/)).toBeTruthy();
  expect(screen.getByText('最终回执未确认；未自动重放。')).toBeTruthy();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(9000);
  });
  expect(getProjectExecutions).toHaveBeenCalledTimes(2);
});

it('aborts history reads and ignores late records when switching projects', async () => {
  let finish!: (value: Awaited<ReturnType<typeof getProjectExecutions>>) => void;
  vi.mocked(getProjectExecutions)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValueOnce({
      sourceDigest: 'other',
      nextCursor: null,
      executionPolicy: '另一个项目',
      executions: []
    });
  const view = render(<ProjectExecutionReview projectId="project" reload={0} />);
  const signal = vi.mocked(getProjectExecutions).mock.calls[0]![1]!;
  view.rerender(<ProjectExecutionReview projectId="other" reload={0} />);
  await screen.findByText('另一个项目');
  expect(signal.aborted).toBe(true);
  await act(async () => {
    finish({
      sourceDigest: 'current',
      nextCursor: null,
      executionPolicy: '旧项目',
      executions: [runningRecord]
    });
  });
  expect(screen.queryByText('旧项目')).toBeNull();
  expect(screen.queryByText(/执行中/)).toBeNull();
});

it.each(['conflicts', 'rejected', 'skippedOversized', 'skippedInvalid', 'scanTruncated'] as const)(
  'shows incomplete synchronization even when the command exits successfully (%s)',
  async (field) => {
    const workspace = {
      conflicts: [],
      rejected: [],
      skippedOversized: [],
      skippedInvalid: [],
      scanTruncated: false,
      [field]:
        field === 'scanTruncated'
          ? true
          : field === 'conflicts' || field === 'rejected'
            ? [{ path: 'src/task.ts', reason: 'changed' }]
            : ['src/task.ts']
    };
    vi.mocked(getProjectExecutions).mockResolvedValue({
      sourceDigest: 'current',
      nextCursor: null,
      executionPolicy: '隔离执行',
      executions: [
        {
          ...runningRecord,
          status: 'completed',
          result: {
            exitCode: 0,
            signal: null,
            timedOut: false,
            canceled: false,
            durationMs: 1,
            image: 'test-runtime',
            stdout: { text: '', totalBytes: 0, truncated: false },
            stderr: { text: '', totalBytes: 0, truncated: false },
            workspace
          }
        }
      ]
    });
    render(<ProjectExecutionReview projectId="project" reload={0} />);
    await screen.findByText(/退出码 0/);
    expect(screen.getByRole('status').textContent).toContain('执行结果尚未完整同步');
  }
);
it('distinguishes successful commands against old source from current validation', async () => {
  vi.mocked(getProjectExecutions).mockResolvedValue({
    sourceDigest: 'current',
    nextCursor: null,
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
          dependencySnapshot: {
            manager: 'npm',
            root: 'apps/web',
            digest: 'd'.repeat(64),
            policy: 'npm-ci-offline-ignore-scripts-v1'
          },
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
  expect(screen.getByText('d'.repeat(64))).toBeTruthy();
  expect(screen.getByText(/依赖环境：npm/).textContent).toContain('apps/web');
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
    nextCursor: null,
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
