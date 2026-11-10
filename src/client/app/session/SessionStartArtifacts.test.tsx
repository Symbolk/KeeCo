import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionStartArtifacts } from './SessionStartArtifacts';
import { describeSessionResource } from './sessionApi';
import type { SessionItemView } from './types';
vi.mock('./sessionApi', () => ({ describeSessionResource: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const artifact = (resourceId: string, versionRef = 'v1'): SessionItemView => ({
  itemId: `${resourceId}:${versionRef}`,
  sessionId: 'session',
  kind: 'artifact_version',
  parentItemId: null,
  revision: 1,
  throughCursor: 'cursor',
  audience: 'members',
  payload: { resourceId, versionRef }
});
it('shows the latest numeric revision per resource without merging same-name files', async () => {
  vi.mocked(describeSessionResource).mockResolvedValue({
    name: '方案.docx',
    digest: 'digest',
    contentLength: 100,
    documentId: 'document'
  });
  const onOpen = vi.fn().mockResolvedValue(true);
  render(
    <SessionStartArtifacts
      artifacts={[artifact('a', 'v2'), artifact('a', 'v10'), artifact('a', 'v3'), artifact('b')]}
      onOpen={onOpen}
    />
  );
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: '打开产物 方案.docx' })).toHaveLength(2)
  );
  expect(describeSessionResource).toHaveBeenCalledTimes(2);
  expect(describeSessionResource).toHaveBeenCalledWith('session', 'a', 'v10');
  fireEvent.click(screen.getAllByRole('button', { name: '打开产物 方案.docx' })[1]!);
  expect(onOpen).toHaveBeenCalledWith(
    { sessionId: 'session', resourceId: 'a', versionRef: 'v10' },
    expect.objectContaining({ documentId: 'document' })
  );
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByRole('button', { name: '我的文件' })).toBeNull();
});
it('loads a bounded set of results and reveals more on demand', async () => {
  vi.mocked(describeSessionResource).mockImplementation(async (_session, id) => ({
    name: `${id}.pdf`,
    digest: 'digest',
    contentLength: 100
  }));
  render(
    <SessionStartArtifacts
      artifacts={Array.from({ length: 12 }, (_, i) => artifact(String(i)))}
      onOpen={() => true}
    />
  );
  await waitFor(() => expect(screen.getAllByRole('button', { name: /打开产物/ })).toHaveLength(8));
  expect(describeSessionResource).toHaveBeenCalledTimes(8);
  fireEvent.click(screen.getByRole('button', { name: '显示更多产物' }));
  await waitFor(() => expect(screen.getAllByRole('button', { name: /打开产物/ })).toHaveLength(12));
  expect(screen.queryByRole('button', { name: '显示更多产物' })).toBeNull();
});
it('retries failed metadata and keeps an unsuccessful open available without double-opening', async () => {
  vi.mocked(describeSessionResource)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ name: '计划.xlsx', digest: 'd', contentLength: 1 });
  let finish!: (opened: boolean) => void;
  const onOpen = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  render(<SessionStartArtifacts artifacts={[artifact('a')]} onOpen={onOpen} />);
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    expect.stringContaining('产物信息无法读取')
  );
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  const button = await screen.findByRole('button', { name: '打开产物 计划.xlsx' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(onOpen).toHaveBeenCalledTimes(1);
  await act(async () => finish(false));
  expect(screen.getByRole('alert').textContent).toContain('未能打开');
  expect(button).toHaveProperty('disabled', false);
});
