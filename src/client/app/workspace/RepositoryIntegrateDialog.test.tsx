import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '@keeco/shared/api';
import { RepositoryIntegrateDialog } from '@keeco/plugins/builtin/projects/client/workspace/RepositoryIntegrateDialog';
import { FileOpenProvider } from '../../shared/pluginUI/fileNavigation';
vi.mock('@keeco/shared/api', () => ({ apiCommand: vi.fn(), apiGet: vi.fn() }));
const reference = {
  provider: 'github' as const,
  connectionId: '019a15af-3605-7400-91ec-ffc8191cc668',
  projectId: '019a15af-3605-7400-91ec-ffc8191cc669',
  owner: 'owner',
  repo: 'app',
  branch: 'main',
  expectedRepositoryId: '42',
  localCommit: 'a'.repeat(40),
  remoteCommit: 'b'.repeat(40)
};
const review = {
  revision: 'c'.repeat(64),
  mode: 'fast-forward',
  localBranch: 'main',
  localCommit: reference.localCommit,
  remoteCommit: reference.remoteCommit,
  affectedPaths: ['file.ts']
};
const openGit = vi.fn(),
  close = vi.fn(),
  guard = vi.fn(async () => true);
function show() {
  return render(
    <FileOpenProvider
      openFile={() => true}
      project={{ openProjectFile: vi.fn(), openGit, beforeFileChange: guard }}
    >
      <RepositoryIntegrateDialog
        reference={reference}
        comparisonRevision={'d'.repeat(64)}
        onClose={close}
      />
    </FileOpenProvider>
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  guard.mockResolvedValue(true);
});
it('requires write consent and a clean editor before applying the exact reviewed revision once', async () => {
  vi.mocked(apiGet).mockResolvedValue({ review });
  vi.mocked(apiCommand).mockResolvedValue({ result: { state: 'complete', notice: '已快进' } });
  show();
  const confirm = await screen.findByRole('button', { name: '确认合入' });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  expect(apiCommand).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('checkbox', { name: '允许此连接合入当前项目' }));
  fireEvent.click(confirm);
  await screen.findByText('已快进');
  expect(guard).toHaveBeenCalledWith(reference.projectId, '');
  expect(apiCommand).toHaveBeenLastCalledWith('/api/v1/repositories/integrate', {
    ...reference,
    expectedComparisonRevision: 'd'.repeat(64),
    expectedRevision: review.revision,
    confirm: true
  });
  expect(screen.queryByRole('button', { name: '确认合入' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看源代码管理' }));
  expect(openGit).toHaveBeenCalledWith(reference.projectId);
  expect(close).toHaveBeenCalledTimes(1);
});
it('keeps writes disabled when the backend reports existing work', async () => {
  vi.mocked(apiGet).mockResolvedValue({
    review: { ...review, mode: 'unavailable', unavailableReason: '请先提交已有修改' }
  });
  vi.mocked(apiCommand).mockResolvedValue({});
  show();
  await screen.findByText('请先提交已有修改');
  expect(screen.queryByRole('button', { name: '确认合入' })).toBeNull();
  expect(apiCommand).toHaveBeenCalledTimes(1);
});
it('does not grant writes or execute when the editor draft guard declines', async () => {
  guard.mockResolvedValue(false);
  vi.mocked(apiGet).mockResolvedValue({ review });
  vi.mocked(apiCommand).mockResolvedValue({});
  show();
  await screen.findByRole('button', { name: '确认合入' });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '确认合入' }));
  await screen.findByText('请先保存编辑器草稿，或完成正在进行的文件操作。');
  expect(apiCommand).toHaveBeenCalledTimes(1);
});
it('routes an uncertain write to inspection without offering a blind retry', async () => {
  vi.mocked(apiGet).mockResolvedValue({ review: { ...review, mode: 'merge' } });
  vi.mocked(apiCommand).mockImplementation(async (path) => {
    if (path.endsWith('/integrate')) throw Error('连接中断');
    return {};
  });
  show();
  await screen.findByRole('button', { name: '确认合入' });
  expect(screen.getByText(/两端历史已分叉/)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '确认合入' }));
  await screen.findByText('请先核对当前 Git 状态，部分文件或分支可能已更新。');
  expect(screen.queryByRole('button', { name: '确认合入' })).toBeNull();
  expect(screen.queryByRole('button', { name: '重新核对合入范围' })).toBeNull();
  await waitFor(() => expect(apiCommand).toHaveBeenCalledTimes(3));
});
