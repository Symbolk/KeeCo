import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ create: vi.fn(), changed: vi.fn() }));
vi.mock('../../shared/api/highlights', () => ({ createHighlight: mocks.create }));
vi.mock('./highlightsShared', () => ({ notifyHighlightsChanged: mocks.changed }));
vi.mock('./ArtifactPreview', () => ({
  ArtifactIcon: () => null,
  useResourceDescription: () => ({
    description: { name: '发布计划.md', mediaType: 'text/markdown', contentLength: 25 },
    failed: false
  }),
  useResourceObjectUrl: () => ({ url: null })
}));
import { ArtifactCard } from './ArtifactCard';
import type { SessionItemView } from './types';
const item: SessionItemView = {
  itemId: 'server-issued-item',
  sessionId: 'server-issued-session',
  kind: 'artifact_version',
  parentItemId: null,
  revision: 1,
  throughCursor: '1',
  audience: 'members',
  payload: { resourceId: 'server-issued-resource', versionRef: 'revision-2' }
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.create.mockResolvedValue({ id: 'server-issued-highlight' });
});
it('marks the delivered version and opens that same version', async () => {
  const open = vi.fn();
  render(<ArtifactCard item={item} onOpen={open} />);
  fireEvent.click(screen.getByRole('button', { name: '添加到收藏夹' }));
  await screen.findByRole('button', { name: '已添加到收藏夹' });
  expect(mocks.create).toHaveBeenCalledWith({
    scope: { kind: 'session', sessionId: item.sessionId },
    type: 'file',
    source: {
      kind: 'artifact_version',
      sessionId: item.sessionId,
      resourceId: 'server-issued-resource',
      versionRef: 'revision-2'
    },
    title: '发布计划.md'
  });
  expect(mocks.changed).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByTitle('打开文件内容'));
  expect(open).toHaveBeenCalledWith('server-issued-resource', 'revision-2');
});
it('allows retry after a failed mark without reporting success', async () => {
  mocks.create.mockRejectedValueOnce(new Error('offline'));
  render(<ArtifactCard item={item} onOpen={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '添加到收藏夹' }));
  fireEvent.click(await screen.findByRole('button', { name: '标记失败，请重试' }));
  await waitFor(() => expect(mocks.changed).toHaveBeenCalledOnce());
  expect(mocks.create).toHaveBeenCalledTimes(2);
});
