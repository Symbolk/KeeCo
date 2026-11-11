import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProjectGitConflictReview } from '@keeco/contracts';
import { ProjectGitConflictView } from './ProjectGitConflictView';
import { FileOpenProvider } from '@keeco/shared/pluginUI/fileNavigation';
import {
  getProjectGitConflict,
  resolveProjectGitConflict
} from '@keeco/plugins/builtin/projects/client/projectApi';
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  getProjectGitConflict: vi.fn(),
  resolveProjectGitConflict: vi.fn()
}));
vi.mock('@keeco/components/advanced/CodeEditor', () => ({
  default: ({ value, options }: { value: string; options: { ariaLabel: string } }) => (
    <pre aria-label={options.ariaLabel}>{value}</pre>
  )
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const review = (overrides: Partial<ProjectGitConflictReview> = {}): ProjectGitConflictReview => ({
  path: 'a.ts',
  revision: 'a'.repeat(64),
  base: { state: 'text', text: 'base' },
  current: { state: 'text', text: 'ours' },
  incoming: { state: 'absent' },
  working: { state: 'text', text: 'resolved' },
  canResolve: true,
  hasMarkers: false,
  ...overrides
});
it('opens the shared editor and requires explicit acknowledgement of remaining markers', async () => {
  vi.mocked(getProjectGitConflict).mockResolvedValue(review({ hasMarkers: true }));
  const openProjectFile = vi.fn();
  const beforeFileChange = vi.fn().mockResolvedValue(true);
  const onResolved = vi.fn();
  render(
    <FileOpenProvider
      openFile={() => true}
      project={{ openProjectFile, openGit: vi.fn(), beforeFileChange }}
    >
      <ProjectGitConflictView projectId="p" path="a.ts" onResolved={onResolved} />
    </FileOpenProvider>
  );
  await screen.findByText('ours');
  fireEvent.click(screen.getByRole('tab', { name: '传入侧' }));
  expect(await screen.findByText('此版本中没有该文件')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '编辑结果' }));
  expect(openProjectFile).toHaveBeenCalledWith('p', 'a.ts', { preview: false });
  const resolve = screen.getByRole('button', { name: '标记解决并暂存' }) as HTMLButtonElement;
  expect(resolve.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(resolve);
  await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
  expect(beforeFileChange).toHaveBeenCalledWith('p', 'a.ts');
  expect(resolveProjectGitConflict).toHaveBeenCalledWith('p', {
    path: 'a.ts',
    expectedRevision: 'a'.repeat(64),
    acknowledgeMarkers: true
  });
});
it('honors unsaved draft cancellation and removes stale results on an index conflict', async () => {
  vi.mocked(getProjectGitConflict).mockResolvedValue(review());
  vi.mocked(resolveProjectGitConflict).mockRejectedValue(new Error('文件已变化，请重新读取'));
  const beforeFileChange = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const onResolved = vi.fn();
  render(
    <FileOpenProvider
      openFile={() => true}
      project={{ openProjectFile: vi.fn(), openGit: vi.fn(), beforeFileChange }}
    >
      <ProjectGitConflictView projectId="p" path="a.ts" onResolved={onResolved} />
    </FileOpenProvider>
  );
  await screen.findByText('resolved');
  fireEvent.click(screen.getByRole('button', { name: '标记解决并暂存' }));
  await waitFor(() => expect(beforeFileChange).toHaveBeenCalledOnce());
  expect(resolveProjectGitConflict).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: '标记解决并暂存' }) as HTMLButtonElement).disabled
    ).toBe(false)
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '标记解决并暂存' }).classList.contains('ant-btn-loading')
    ).toBe(false)
  );
  fireEvent.click(screen.getByRole('button', { name: '标记解决并暂存' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('resolved')).toBeNull();
  expect(onResolved).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新读取' }));
  await screen.findByText('resolved');
});
it('labels a deletion explicitly instead of presenting an empty file result', async () => {
  vi.mocked(getProjectGitConflict).mockResolvedValue(review({ working: { state: 'absent' } }));
  render(<ProjectGitConflictView projectId="p" path="a.ts" onResolved={vi.fn()} />);
  await screen.findByRole('button', { name: '确认删除并标记解决' });
  expect((screen.getByRole('button', { name: '编辑结果' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});
