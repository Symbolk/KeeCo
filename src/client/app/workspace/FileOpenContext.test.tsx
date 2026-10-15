import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FileOpenProvider, fileEntryKey } from './FileOpenContext';
import { filePreviewPresentation } from './FilePreviewContent';
import { PersonalFilesBrowser } from './PersonalFilesBrowser';
import type { FileEntry } from './FileEntries';
const read = vi.hoisted(() => vi.fn());
const write = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', async importOriginal => ({ ...(await importOriginal<typeof import('@keeco/shared/api')>()), apiQuery: read, apiRequest: write }));
const entry: FileEntry = {
  id: 'server-document',
  kind: 'document',
  name: '方案.md',
  mediaType: 'text/markdown',
  preview: '# 方案',
  sizeBytes: 12,
  version: 1,
  updatedAt: ''
};
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('opens a file from the existing personal filesystem through the host, preserving its canonical identity', async () => {
  read.mockResolvedValue({ directoriesReady: true, ancestors: [], hasMore: false, data: [entry] });
  const open = vi.fn(() => true);
  render(
    <MemoryRouter>
      <FileOpenProvider openFile={open}>
        <PersonalFilesBrowser compact />
      </FileOpenProvider>
    </MemoryRouter>
  );
  fireEvent.doubleClick(await screen.findByRole('button', { name: /方案.md/ }));
  await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith(entry));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it('uses one identity for a document across Files and conversation while keeping attachments distinct', () => {
  expect(fileEntryKey(entry)).toBe('document:server-document');
  expect(fileEntryKey({ kind: 'attachment', id: entry.id })).toBe('attachment:server-document');
  expect(filePreviewPresentation(entry)).toMatchObject({ inlineSource: false, office: true });
  expect(
    filePreviewPresentation({ ...entry, name: '方案.docx', preview: undefined })
  ).toMatchObject({ office: true });
  expect(
    filePreviewPresentation({
      ...entry,
      kind: 'attachment',
      name: '方案.pdf',
      mediaType: 'application/pdf'
    })
  ).toMatchObject({ office: true, kind: 'pdf' });
  expect(
    filePreviewPresentation({
      ...entry,
      kind: 'attachment',
      name: 'page.html',
      mediaType: 'text/html'
    })
  ).toMatchObject({ office: true, kind: 'html' });
});

it('creates a manual Word file and opens the returned authoritative entry without a model', async () => {
  const created = {
    ...entry,
    id: 'server-new-document',
    name: '新建Word 文档.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  };
  read.mockImplementation((url: string) =>
    Promise.resolve(
      url.endsWith('/entry')
        ? created
        : { directoriesReady: true, ancestors: [], hasMore: false, data: [] }
    )
  );
  write.mockResolvedValue({ id: created.id, kind: 'document', name: created.name });
  const open = vi.fn(() => true);
  render(
    <MemoryRouter>
      <FileOpenProvider openFile={open}>
        <PersonalFilesBrowser compact />
      </FileOpenProvider>
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('button', { name: '新建文件' }));
  expect(screen.getByRole('textbox', { name: '名称' }).getAttribute('value')).toBe(created.name);
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
  await waitFor(() => expect(open).toHaveBeenCalledExactlyOnceWith(created));
  expect(write).toHaveBeenCalledExactlyOnceWith('/api/v1/files/operations', {
    body: { action: 'create-file', name: created.name, parentId: null }
  });
});

it('cancels manual creation without writing a file', async () => {
  read.mockResolvedValue({ directoriesReady: true, ancestors: [], hasMore: false, data: [] });
  render(
    <MemoryRouter>
      <PersonalFilesBrowser compact />
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('button', { name: '新建文件' }));
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
  expect(write).not.toHaveBeenCalled();
});

it('keeps an unsupported filename in the dialog without creating an orphan', async () => {
  read.mockResolvedValue({ directoriesReady: true, ancestors: [], hasMore: false, data: [] });
  render(
    <MemoryRouter>
      <PersonalFilesBrowser compact />
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('button', { name: '新建文件' }));
  fireEvent.change(screen.getByRole('textbox', { name: '名称' }), {
    target: { value: 'wrong.pdf' }
  });
  fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
  expect((await screen.findByRole('alert')).textContent).toContain('请输入有效名称');
  expect(write).not.toHaveBeenCalled();
});
