import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectGitBranchDialog } from './ProjectGitBranchDialog';
import { FileOpenProvider } from '@keeco/shared/pluginUI/fileNavigation';
import {
  changeProjectBranch,
  getProjectBranches
} from '@keeco/plugins/builtin/projects/client/projectApi';
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  changeProjectBranch: vi.fn(),
  getProjectBranches: vi.fn()
}));
const review = {
  revision: 'a'.repeat(64),
  current: 'main',
  head: 'b'.repeat(40),
  truncated: false,
  branches: [
    { name: 'main', commit: 'b'.repeat(40), checkedOutElsewhere: false },
    { name: 'feature', commit: 'c'.repeat(40), checkedOutElsewhere: false },
    { name: 'occupied', commit: 'c'.repeat(40), checkedOutElsewhere: true }
  ]
};
beforeEach(() => vi.mocked(getProjectBranches).mockResolvedValue(review));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('guards every editor before switching and refreshes the shared project afterward', async () => {
  const guard = vi.fn().mockResolvedValue(true),
    complete = vi.fn(),
    refresh = vi.fn();
  window.addEventListener('keeco-project-files-changed', refresh);
  vi.mocked(changeProjectBranch).mockResolvedValue({ branch: 'feature', head: 'c'.repeat(40) });
  render(
    <FileOpenProvider
      openFile={() => true}
      project={{ openProjectFile: vi.fn(), openGit: vi.fn(), beforeFileChange: guard }}
    >
      <ProjectGitBranchDialog projectId="p" open onClose={vi.fn()} onComplete={complete} />
    </FileOpenProvider>
  );
  expect(
    (await screen.findByRole('button', { name: '切换到 main' })).hasAttribute('aria-current')
  ).toBe(true);
  expect(screen.getByRole('button', { name: '切换到 occupied' }).hasAttribute('disabled')).toBe(
    true
  );
  fireEvent.click(screen.getByRole('button', { name: '切换到 feature' }));
  await waitFor(() => expect(complete).toHaveBeenCalled());
  expect(guard).toHaveBeenCalledWith('p', '');
  expect(changeProjectBranch).toHaveBeenCalledWith('p', {
    action: 'switch',
    name: 'feature',
    expectedRevision: review.revision
  });
  expect(guard.mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(changeProjectBranch).mock.invocationCallOrder[0]!
  );
  expect(refresh).toHaveBeenCalledTimes(1);
  window.removeEventListener('keeco-project-files-changed', refresh);
});
it('keeps input after a failed creation and requires explicit refresh before retrying', async () => {
  vi.mocked(changeProjectBranch).mockRejectedValue(new Error('分支状态已变化'));
  render(<ProjectGitBranchDialog projectId="p" open onClose={vi.fn()} onComplete={vi.fn()} />);
  await screen.findByRole('button', { name: '切换到 main' });
  fireEvent.change(screen.getByLabelText('搜索或创建分支'), { target: { value: 'feature/new' } });
  fireEvent.click(screen.getByRole('button', { name: /创建并切换到/ }));
  await screen.findByText('分支状态已变化');
  expect((screen.getByLabelText('搜索或创建分支') as HTMLInputElement).value).toBe('feature/new');
  expect(screen.queryByRole('button', { name: /创建并切换到/ })).toBeNull();
  vi.mocked(getProjectBranches).mockResolvedValue({ ...review, revision: 'd'.repeat(64) });
  fireEvent.click(screen.getByRole('button', { name: '刷新分支' }));
  fireEvent.click(await screen.findByRole('button', { name: /创建并切换到/ }));
  await waitFor(() => expect(changeProjectBranch).toHaveBeenCalledTimes(2));
  expect(vi.mocked(changeProjectBranch).mock.calls[1]![1].expectedRevision).toBe('d'.repeat(64));
});
it('does not mutate Git when an editor is busy or cannot preserve its draft', async () => {
  render(
    <FileOpenProvider
      openFile={() => true}
      project={{
        openProjectFile: vi.fn(),
        openGit: vi.fn(),
        beforeFileChange: vi.fn().mockResolvedValue(false)
      }}
    >
      <ProjectGitBranchDialog projectId="p" open onClose={vi.fn()} onComplete={vi.fn()} />
    </FileOpenProvider>
  );
  fireEvent.click(await screen.findByRole('button', { name: '切换到 feature' }));
  await screen.findByText('请先完成正在进行的文件操作，或保存编辑器草稿后再切换。');
  expect(changeProjectBranch).not.toHaveBeenCalled();
});
