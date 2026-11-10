import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const resource = vi.hoisted(() => ({
  description: { name: '发布计划.md', mediaType: 'text/markdown', contentLength: 25 } as {
    name: string;
    mediaType: string;
    contentLength: number;
    documentId?: string;
    documentVersion?: number;
  }
}));
const mocks = vi.hoisted(() => ({ create: vi.fn(), changed: vi.fn() }));
vi.mock('../../shared/api/highlights', () => ({ createHighlight: mocks.create }));
vi.mock('./highlightsShared', () => ({ notifyHighlightsChanged: mocks.changed }));
vi.mock('./ArtifactPreview', () => ({
  ArtifactIcon: () => null,
  useResourceDescription: () => ({
    description: resource.description,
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
afterEach(cleanup);
it('opens the delivered version without a favorites action or mutation', () => {
  const open = vi.fn();
  render(<ArtifactCard item={item} onOpen={open} />);
  expect(screen.queryByRole('button', { name: '添加到收藏夹' })).toBeNull();
  fireEvent.click(screen.getByTitle('打开文件内容'));
  expect(open).toHaveBeenCalledWith('server-issued-resource', 'revision-2');
  expect(mocks.create).not.toHaveBeenCalled();
});
it('offers an explicit version menu separately from the ordinary file open', async () => {
  resource.description = {
    name: '报告.docx',
    mediaType: '',
    contentLength: 25,
    documentId: 'doc',
    documentVersion: 2
  };
  const open = vi.fn();
  render(<ArtifactCard item={item} onOpen={open} />);
  fireEvent.click(screen.getByTitle('打开文件内容'));
  expect(open).toHaveBeenLastCalledWith('server-issued-resource', 'revision-2');
  fireEvent.click(screen.getByRole('button', { name: '报告.docx 的版本操作' }));
  fireEvent.click(await screen.findByText('查看生成时版本 v2'));
  expect(open).toHaveBeenLastCalledWith('server-issued-resource', 'revision-2', 'snapshot');
});
