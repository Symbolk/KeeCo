import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { FileOpenProvider, fileEntryKey } from '../../shared/pluginUI/fileNavigation';
import { filePreviewPresentation } from './FilePreviewContent';
import { PersonalFilesBrowser } from './PersonalFilesBrowser';
import type { FileEntry } from './FileEntries';
const read = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', () => ({ apiQuery: read, apiRequest: vi.fn() }));
vi.mock('../session/sessionApi', () => ({ listSessions: async () => ({ sessions: [] }) }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: null }) }));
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
      <QueryClientProvider client={new QueryClient()}>
        <FileOpenProvider openFile={open}>
          <PersonalFilesBrowser compact />
        </FileOpenProvider>
      </QueryClientProvider>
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
