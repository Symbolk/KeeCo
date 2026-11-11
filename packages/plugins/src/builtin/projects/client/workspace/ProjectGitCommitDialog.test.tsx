import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectGitCommitDialog } from './ProjectGitCommitDialog';
import {
  getProjectCommitPreview,
  commitProjectStaged
} from '@keeco/plugins/builtin/projects/client/projectApi';
vi.mock('@keeco/plugins/builtin/projects/client/projectApi', () => ({
  getProjectCommitPreview: vi.fn(),
  commitProjectStaged: vi.fn()
}));
const preview = {
  revision: 'a'.repeat(64),
  branch: 'main',
  paths: ['src/a.ts'],
  author: { name: 'Reviewer', email: 'review@example.invalid' }
};
beforeEach(() => {
  vi.mocked(getProjectCommitPreview).mockResolvedValue(preview);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('shows the reviewed branch, staged paths and identity before submitting that exact revision', async () => {
  const complete = vi.fn();
  vi.mocked(commitProjectStaged).mockResolvedValue({
    commit: 'b'.repeat(40),
    branch: 'main',
    paths: ['src/a.ts']
  });
  render(
    <ProjectGitCommitDialog
      projectId="p"
      open
      onClose={vi.fn()}
      onReview={vi.fn()}
      onComplete={complete}
    />
  );
  await screen.findByText('提交到 main');
  expect(screen.getByText('src/a.ts')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('提交说明'), { target: { value: '修复解析' } });
  const submit = screen.getByRole('button', { name: '提交已暂存内容' });
  await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
  fireEvent.click(submit);
  await waitFor(() => expect(complete).toHaveBeenCalled());
  expect(commitProjectStaged).toHaveBeenCalledWith('p', {
    expectedRevision: preview.revision,
    message: '修复解析',
    author: preview.author
  });
});
it('retains the message after a stale revision and requires a fresh review before retry', async () => {
  vi.mocked(commitProjectStaged).mockRejectedValue(new Error('暂存区已变化'));
  render(
    <ProjectGitCommitDialog
      projectId="p"
      open
      onClose={vi.fn()}
      onReview={vi.fn()}
      onComplete={vi.fn()}
    />
  );
  await screen.findByText('提交到 main');
  fireEvent.change(screen.getByLabelText('提交说明'), { target: { value: '保留这段说明' } });
  fireEvent.click(screen.getByRole('button', { name: '提交已暂存内容' }));
  await screen.findByText('暂存区已变化');
  expect((screen.getByLabelText('提交说明') as HTMLTextAreaElement).value).toBe('保留这段说明');
  expect(screen.getByRole('button', { name: '提交已暂存内容' }).hasAttribute('disabled')).toBe(
    true
  );
  vi.mocked(getProjectCommitPreview).mockResolvedValue({
    ...preview,
    revision: 'c'.repeat(64),
    paths: ['src/a.ts', 'src/b.ts']
  });
  fireEvent.click(screen.getByRole('button', { name: '重新读取暂存区' }));
  await screen.findByText('src/b.ts');
  expect(commitProjectStaged).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '提交已暂存内容' }));
  await waitFor(() => expect(commitProjectStaged).toHaveBeenCalledTimes(2));
  expect(vi.mocked(commitProjectStaged).mock.calls[1]![1].expectedRevision).toBe('c'.repeat(64));
});
