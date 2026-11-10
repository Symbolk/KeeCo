import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FilePreviewTab } from './FilePreviewTab';
import { SessionTabs } from '../session/SessionTabs';
import {
  downloadAgentAttachment,
  readAgentAttachmentBlob
} from '../../shared/api/agentAttachments';

vi.mock('../../shared/api/agentAttachments', () => ({
  downloadAgentAttachment: vi.fn(async () => {}),
  readAgentAttachmentBlob: vi.fn(async () => new Blob(['hello']))
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('retries a failed preview without closing its file tab', async () => {
  vi.mocked(readAgentAttachmentBlob).mockRejectedValueOnce(new Error('offline'));
  render(
    <FilePreviewTab
      entry={{
        kind: 'attachment',
        id: 'retry',
        name: 'retry.txt',
        mediaType: 'text/plain',
        version: null,
        updatedAt: '',
        sizeBytes: 5
      }}
      actionsContainer={null}
      onClose={() => {
        throw new Error('must keep the tab open');
      }}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '重试文件预览' }));
  await screen.findByText('hello');
});

it('shares ordinary file actions outside the tab bar and hides inactive file actions', async () => {
  const entry = {
    kind: 'attachment' as const,
    id: 'attachment',
    name: 'notes.txt',
    mediaType: 'text/plain',
    version: null,
    updatedAt: '2026-10-13T00:00:00Z',
    sizeBytes: 5
  };
  const props = {
    tabs: [
      { key: 'file', kind: 'file' as const, title: entry.name, entry },
      { key: 'start', kind: 'start' as const, title: '新标签页' }
    ],
    active: 'file',
    full: false,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onHide: vi.fn(),
    onNew: vi.fn(),
    onToggleFull: vi.fn(),
    documentPane: null,
    renderTab: (tab: { key: string }, actionsContainer: HTMLElement | null) =>
      tab.key === 'file' ? (
        <FilePreviewTab entry={entry} actionsContainer={actionsContainer} onClose={() => {}} />
      ) : null
  };
  const { rerender } = render(<SessionTabs {...props} />);
  await screen.findByText('hello');
  expect(screen.queryByRole('heading', { name: entry.name })).toBeNull();
  expect(screen.getAllByText(entry.name)).toHaveLength(1);
  const actions = screen.getByRole('toolbar', { name: '文件操作' });
  expect(actions.closest('.keeco-editor-tab-header')).toBeNull();
  expect(screen.queryByRole('button', { name: '更多文件操作' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: '下载附件' }));
  await waitFor(() =>
    expect(downloadAgentAttachment).toHaveBeenCalledWith('attachment', 'notes.txt')
  );
  rerender(<SessionTabs {...props} active="start" />);
  expect(screen.queryByRole('button', { name: '下载附件' })).toBeNull();
  rerender(<SessionTabs {...props} />);
  expect(readAgentAttachmentBlob).toHaveBeenCalledTimes(1);
});
