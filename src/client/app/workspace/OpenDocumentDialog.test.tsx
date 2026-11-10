import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenDocumentDialog } from './OpenDocumentDialog';
import { readFileDirectory, type FileEntry } from './FileEntries';
vi.mock('./FileEntries', () => ({ readFileDirectory: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const doc: FileEntry = {
  id: 'server-document',
  name: '方案.docx',
  kind: 'document',
  mediaType: 'application/docx',
  sizeBytes: 42,
  version: 1,
  updatedAt: ''
};
const folder: FileEntry = { ...doc, id: 'server-folder', name: '资料', kind: 'folder' };
it('opens one document from a transient picker and keeps failures available for retry', async () => {
  vi.mocked(readFileDirectory).mockResolvedValue({
    directoriesReady: true,
    ancestors: [],
    hasMore: false,
    data: [doc]
  });
  const onOpen = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    onClose = vi.fn();
  render(<OpenDocumentDialog onOpen={onOpen} onClose={onClose} />);
  fireEvent.click(await screen.findByRole('button', { name: /方案\.docx/ }));
  await screen.findByText('文档未打开，请重试或选择其他文档。');
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onOpen).toHaveBeenLastCalledWith(doc);
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(screen.queryByRole('button', { name: '文件操作' })).toBeNull();
});
it('navigates a folder without opening a tab, filters its names, then returns to the parent', async () => {
  vi.mocked(readFileDirectory).mockImplementation(async (id) => ({
    directoriesReady: true,
    ancestors: id ? [{ id: folder.id, name: folder.name }] : [],
    hasMore: false,
    data: id ? [doc] : [folder]
  }));
  const onOpen = vi.fn();
  render(<OpenDocumentDialog onOpen={onOpen} onClose={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: /资料.*文件夹/ }));
  await screen.findByRole('button', { name: /方案\.docx/ });
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^资料$/ }));
  expect(screen.getByRole('button', { name: /方案\.docx/ })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '筛选当前文件夹' }), {
    target: { value: '其他' }
  });
  expect(screen.queryByRole('button', { name: /方案\.docx/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回上级文件夹' }));
  await screen.findByRole('button', { name: /资料.*文件夹/ });
  expect(screen.getByRole('textbox', { name: '筛选当前文件夹' })).toHaveProperty('value', '');
});
it('does not open multiple documents or dismiss the picker while a selected document is opening', async () => {
  vi.mocked(readFileDirectory).mockResolvedValue({
    directoriesReady: true,
    ancestors: [],
    hasMore: false,
    data: [doc]
  });
  let finish!: (value: boolean) => void;
  const onOpen = vi.fn(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const onClose = vi.fn();
  render(<OpenDocumentDialog onOpen={onOpen} onClose={onClose} />);
  const entry = await screen.findByRole('button', { name: /方案\.docx/ });
  fireEvent.click(entry);
  fireEvent.click(entry);
  expect(onOpen).toHaveBeenCalledOnce();
  expect(entry.hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
  finish(true);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
});
