import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectGitWorkspace } from './ProjectGitWorkspace';
import {
  getProjectWorkspace,
  getProjectWorkspaceDiff,
  getProjectWorkspaceLog
} from '../session/projectApi';
vi.mock('../session/projectApi', () => ({
  getProjectWorkspace: vi.fn(),
  getProjectWorkspaceDiff: vi.fn(),
  getProjectWorkspaceLog: vi.fn()
}));
vi.mock('@keeco/components/advanced/CodeEditor', () => ({
  default: ({ value }: { value: string }) => <pre aria-label="Git 差异">{value}</pre>
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('reads staged and unstaged changes separately with the selected canonical path', async () => {
  vi.mocked(getProjectWorkspace).mockResolvedValue({
    state: null,
    status: {
      branch: 'main',
      dirtyFiles: 1,
      entries: ['MM src/a.ts'],
      entriesTruncated: false,
      exitCode: 0
    }
  });
  vi.mocked(getProjectWorkspaceDiff).mockResolvedValue({
    exitCode: 0,
    patch: 'diff --git a/src/a.ts b/src/a.ts',
    truncated: false,
    totalBytes: 1
  });
  render(<ProjectGitWorkspace projectId="p" actionsContainer={null} />);
  await screen.findByLabelText('Git 差异');
  const files = screen.getAllByRole('button', { name: 'src/a.ts' });
  fireEvent.click(files[1]!);
  await waitFor(() =>
    expect(getProjectWorkspaceDiff).toHaveBeenLastCalledWith('p', 'src/a.ts', true)
  );
  fireEvent.click(files[0]!);
  await waitFor(() =>
    expect(getProjectWorkspaceDiff).toHaveBeenLastCalledWith('p', 'src/a.ts', false)
  );
});
it('reports unavailable Git without claiming a clean repository', async () => {
  vi.mocked(getProjectWorkspace).mockRejectedValue(new Error('Git 未开启'));
  render(<ProjectGitWorkspace projectId="p" actionsContainer={null} />);
  expect((await screen.findByRole('alert')).textContent).toBe('Git 未开启');
  expect(getProjectWorkspaceDiff).not.toHaveBeenCalled();
  expect(screen.queryByText('没有已跟踪文件的未暂存差异')).toBeNull();
});

it('refreshes an open diff after saving a file in the same project', async () => {
  vi.mocked(getProjectWorkspace).mockResolvedValue({
    state: null,
    status: {
      branch: 'main',
      dirtyFiles: 1,
      entries: [' M src/a.ts'],
      entriesTruncated: false,
      exitCode: 0
    }
  });
  vi.mocked(getProjectWorkspaceDiff)
    .mockResolvedValueOnce({ exitCode: 0, patch: 'before save', truncated: false, totalBytes: 11 })
    .mockResolvedValue({ exitCode: 0, patch: 'after save', truncated: false, totalBytes: 10 });
  render(<ProjectGitWorkspace projectId="p" actionsContainer={null} />);
  await screen.findByText('before save');
  fireEvent(window, new CustomEvent('keeco-project-files-changed', { detail: 'other' }));
  expect(getProjectWorkspace).toHaveBeenCalledTimes(1);
  fireEvent(window, new CustomEvent('keeco-project-files-changed', { detail: 'p' }));
  await screen.findByText('after save');
  expect(getProjectWorkspace).toHaveBeenCalledTimes(2);
});

it('omits empty groups and gives history the whole content area', async () => {
  vi.mocked(getProjectWorkspace).mockResolvedValue({
    state: null,
    status: {
      branch: 'main',
      dirtyFiles: 1,
      entries: [' M a.ts'],
      entriesTruncated: false,
      exitCode: 0
    }
  });
  vi.mocked(getProjectWorkspaceDiff).mockResolvedValue({
    exitCode: 0,
    patch: 'file change',
    truncated: false,
    totalBytes: 11
  });
  vi.mocked(getProjectWorkspaceLog).mockResolvedValue({
    exitCode: 0,
    entries: ['abc123 saved file']
  });
  const actions = document.createElement('div');
  document.body.append(actions);
  const view = render(<ProjectGitWorkspace projectId="p" actionsContainer={actions} />);
  await screen.findByText('file change');
  expect(screen.queryByRole('button', { name: '已暂存' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '提交历史' }));
  await screen.findByText('abc123 saved file');
  expect(screen.queryByRole('navigation', { name: 'Git 变更文件' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看差异' }));
  await screen.findByText('file change');
  expect(screen.getByRole('navigation', { name: 'Git 变更文件' })).toBeTruthy();
  view.unmount();
  actions.remove();
});
