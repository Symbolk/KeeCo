import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import FilesPage from './FilesPage';
import { ApiError } from '@keeco/shared/api/errors';

vi.mock('@keeco/plugins/documents/client/OfficePreview', () => ({
  OfficePreviewSurface: ({
    documentId,
    attachmentId,
    name,
    onClose
  }: {
    documentId?: string;
    attachmentId?: string;
    name: string;
    onClose: () => void;
  }) => (
    <div aria-label="文档渲染器" data-document-id={documentId} data-attachment-id={attachmentId}>
      {name}
      <button onClick={onClose}>关闭文档</button>
    </div>
  )
}));

const request = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', async (load) => ({
  ...(await load<typeof import('@keeco/shared/api')>()),
  apiQuery: request
}));

vi.mock('@keeco/shared/auth/useSignedIn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/useSignedIn')>();
  return { ...actual, useSignedIn: () => true };
});

vi.mock('@keeco/components/advanced/auth/GuestAccess', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@keeco/components/advanced/auth/GuestAccess')>();
  return { ...actual, GuestAccessEmpty: () => null };
});

vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ status: 'authenticated' }) }));
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return { ...actual, useAuthChallenge: () => ({ requestLogin: vi.fn() }) };
});

vi.mock('@keeco/shared/hooks', () => ({
  useKnowledgeBases: () => ({
    data: [{ id: 'team-base', name: '团队资料库', itemCount: 2 }],
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
}));
vi.mock('@keeco/plugins/knowledge/client/hooks', () => ({
  useKnowledgeBases: () => ({
    data: [{ id: 'team-base', name: '团队资料库', itemCount: 2 }],
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
}));

vi.mock('../session/sessionApi', async (load) => ({
  ...(await load<typeof import('../session/sessionApi')>()),
  listSessions: async () => ({ sessions: [{ id: 'session', title: '产品研发' }] }),
  describeSessionResource: async () => ({
    name: '交付报告',
    mediaType: 'text/plain',
    contentLength: 12
  })
}));
vi.mock('@keeco/shared/api/client', async (load) => ({
  ...(await load<typeof import('@keeco/shared/api/client')>()),
  apiGet: async (path: string) =>
    path.endsWith('/highlights')
      ? { highlights: [], nextCursor: null }
      : {
          links: [
            {
              linkId: 'delivery',
              relation: 'artifact_delivery',
              sessionId: 'session',
              resourceId: 'document:doc',
              versionRef: 'v1',
              linkedAt: '2026-09-27T00:00:00Z'
            }
          ]
        }
}));

const entry = (id: string, kind: string, name: string) => ({
  id,
  kind,
  name,
  mediaType:
    kind === 'document'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'text/plain',
  sizeBytes: 10,
  version: 1,
  updatedAt: '2026-09-27T00:00:00Z'
});
async function openRow(target: HTMLElement | Promise<HTMLElement>) {
  const element = await target;
  await act(async () => {
    fireEvent.click(element);
  });
}
function BrowserHarness() {
  const location = useLocation();
  return (
    <>
      <QueryClientProvider client={new QueryClient()}>
        <FilesPage />
      </QueryClientProvider>
      <output aria-label="页面地址">{location.pathname + location.search}</output>
    </>
  );
}

beforeEach(() => {
  request.mockImplementation(async (path, options) =>
    path.endsWith('/entry')
      ? { ...entry('doc', 'document', '调研报告'), preview: '报告正文' }
      : {
          ancestors: options.query.parentId ? [{ id: 'folder', name: '项目资料' }] : [],
          hasMore: false,
          directoriesReady: true,
          data: options.query.parentId
            ? [entry('doc', 'document', '调研报告')]
            : [entry('folder', 'folder', '项目资料')]
        }
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('desktop-style file browser', () => {
  it('opens personal, shared and result lists without a session sidebar', async () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/files?section=self']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    expect(await screen.findByRole('button', { name: '交付报告' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '项目与会话' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: '工作空间位置' })).toBeNull();
    unmount();
    render(
      <MemoryRouter initialEntries={['/files?section=tenant']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    expect(await screen.findByRole('button', { name: '团队资料库' })).toBeTruthy();

    cleanup();
    render(
      <MemoryRouter initialEntries={['/files?section=results']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    expect(await screen.findByRole('button', { name: '交付报告' })).toBeTruthy();
  });
  it.each(['/files', '/files?section=self', '/files?section=results', '/files?view=recent'])(
    'opens the current file once across catalog and session versions and keeps independent namesakes at %s',
    async (route) => {
      const file = { ...entry('doc', 'document', '交付报告'), version: 2 };
      const other = { ...file, id: 'another-document' };
      request.mockImplementation(async (path, options) => {
        if (path.endsWith('/scopes')) return { scopes: [] };
        if (path.endsWith('/entry')) return options.query.id === file.id ? file : other;
        return { data: [file, other], ancestors: [], hasMore: false, directoriesReady: true };
      });
      render(
        <MemoryRouter initialEntries={[route]}>
          <BrowserHarness />
        </MemoryRouter>
      );
      const merged = await screen.findByText('会话产物、产品研发');
      const row = merged.closest<HTMLElement>('[role="listitem"]')!;
      expect(screen.getAllByRole('button', { name: '交付报告' })).toHaveLength(2);
      await openRow(within(row).getByRole('button', { name: '交付报告' }));
      expect((await screen.findByLabelText('文档渲染器')).getAttribute('data-document-id')).toBe(
        'doc'
      );
    }
  );
  it('opens in list view and preserves an explicitly chosen layout while navigating', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/files?section=self']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    expect(container.querySelector('.file-system-entries[data-layout="list"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '卡片视图' }));
    expect(container.querySelector('.file-system-entries[data-layout="grid"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(container.querySelector('.file-system-entries[data-layout="list"]')).toBeTruthy();
    await openRow(screen.getByRole('button', { name: /^项目资料$/ }));
    await screen.findByRole('button', { name: /^调研报告$/ });
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    await openRow(screen.getByRole('button', { name: /^调研报告$/ }));
    await screen.findByLabelText('文档渲染器');
    fireEvent.click(screen.getByRole('button', { name: '返回文件列表' }));
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '文件夹路径' })).getByRole('button', {
        name: '会话产物'
      })
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    await waitFor(() =>
      expect(screen.getByLabelText('页面地址').textContent).toBe('/files?section=self&layout=list')
    );
  });
  it('opens a document without a session list and returns to the same folder', async () => {
    render(
      <MemoryRouter initialEntries={['/files?section=self']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await openRow(screen.findByRole('button', { name: /^项目资料$/ }));
    await openRow(screen.findByRole('button', { name: /^调研报告$/ }));
    expect((await screen.findByLabelText('文档渲染器')).getAttribute('data-document-id')).toBe(
      'doc'
    );
    expect(screen.queryByRole('navigation', { name: '项目与会话' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: '文件详情' })).toBeNull();
    expect(screen.queryByRole('button', { name: '详情' })).toBeNull();
    const destination = '/files?section=self&folderId=folder';
    expect(screen.getByLabelText('页面地址').textContent).toBe(destination);
    expect(request.mock.calls.some(([, options]) => options.query?.parentId === 'folder')).toBe(
      true
    );
  });
  it('restores the folder scroll position after closing a preview', async () => {
    render(
      <MemoryRouter initialEntries={['/files?section=self&layout=list']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await openRow(screen.findByRole('button', { name: /^项目资料$/ }));
    await screen.findByRole('button', { name: /^调研报告$/ });
    const area = screen.getByLabelText('会话产物文件区域');
    area.scrollTop = 180;
    fireEvent.scroll(area);
    await openRow(screen.getByRole('button', { name: /^调研报告$/ }));
    await screen.findByLabelText('文档渲染器');
    fireEvent.click(screen.getByRole('button', { name: '返回文件列表' }));
    await screen.findByRole('button', { name: /^调研报告$/ });
    expect(screen.getByLabelText('会话产物文件区域').scrollTop).toBe(180);
  });
  it('rechecks the source after returning and never shows a previously opened document on denial', async () => {
    let denied = false;
    const file = entry('doc', 'document', '评审记录');
    request.mockImplementation(async (path) => {
      if (path.endsWith('/entry')) {
        if (denied) throw Object.assign(new Error('forbidden'), { status: 403 });
        return file;
      }
      return { data: [file], ancestors: [], hasMore: false, directoriesReady: true };
    });
    render(
      <MemoryRouter initialEntries={['/files?section=self&q=评审']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    const row = await screen.findByRole('button', { name: '评审记录' });
    await openRow(row);
    await screen.findByLabelText('文档渲染器');
    fireEvent.click(screen.getByRole('button', { name: '返回文件列表' }));
    denied = true;
    await openRow(row);
    await screen.findByText('没有此文件的读取权限');
    expect(screen.queryByLabelText('文档渲染器')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^返回列表$/ }));
    // Issue #93: the search input lives in the materials navigation, so the
    // surviving filter state is the q term in the page address.
    expect(screen.getByLabelText('页面地址').textContent).toContain('q=评审');
  });
  it('opens attachments with their attachment identity and returns to the same folder', async () => {
    request.mockImplementation(async (path) =>
      path.endsWith('/entry')
        ? entry('attachment', 'attachment', '资料.docx')
        : { data: [], ancestors: [], hasMore: false, directoriesReady: true }
    );
    render(
      <MemoryRouter
        initialEntries={[
          '/files?folderId=folder&fileKind=attachment&fileId=attachment&layout=list'
        ]}
      >
        <BrowserHarness />
      </MemoryRouter>
    );
    expect((await screen.findByLabelText('文档渲染器')).getAttribute('data-attachment-id')).toBe(
      'attachment'
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭文档' }));
    await waitFor(() =>
      expect(screen.getByLabelText('页面地址').textContent).toBe(
        '/files?folderId=folder&layout=list'
      )
    );
    await waitFor(() => expect(screen.queryByLabelText('文档渲染器')).toBeNull());
  });
  it('returns to the root from breadcrumbs without duplicate navigation controls', async () => {
    render(
      <MemoryRouter initialEntries={['/files?section=self']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await openRow(screen.findByRole('button', { name: /^项目资料$/ }));
    await screen.findByRole('button', { name: /^调研报告$/ });
    expect(screen.queryByRole('button', { name: '上一级文件夹' })).toBeNull();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '文件夹路径' })).getByRole('button', {
        name: '会话产物'
      })
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^调研报告$/ })).toBeNull());
    await waitFor(() =>
      expect(screen.getByLabelText('页面地址').textContent).toBe('/files?section=self')
    );
  });
});

it('keeps the original files workspace while requesting the document filter', async () => {
  render(
    <MemoryRouter initialEntries={['/files?type=document&layout=list']}>
      <BrowserHarness />
    </MemoryRouter>
  );
  await screen.findByRole('list', { name: '文件列表' });
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/api/v1/files',
      expect.objectContaining({ query: expect.objectContaining({ type: 'document' }) })
    )
  );
  // Issue #93: create moved to the materials navigation; the explorer's own
  // type filter still marks the original files workspace.
  expect(screen.getAllByRole('combobox').length).toBeGreaterThan(0);
});

it('keeps the core file tree visible and recovers the directory after retry', async () => {
  let enabled = false;
  request.mockImplementation(async () => {
    if (!enabled) throw new ApiError(503, '文件目录正在恢复', { code: 'file_operation_failed' });
    return {
      data: [entry('drafts', 'folder', '草稿')],
      ancestors: [],
      hasMore: false,
      directoriesReady: true
    };
  });
  render(
    <MemoryRouter initialEntries={['/files?section=self']}>
      <BrowserHarness />
    </MemoryRouter>
  );
  // Expand the persisted navigation preference before checking its independent source.
  const expand = screen.queryByRole('button', { name: '展开文件树' });
  if (expand) fireEvent.click(expand);
  expect((await screen.findAllByText('文件目录正在恢复')).length).toBeGreaterThan(0);
  expect(screen.getByRole('tree', { name: '会话产物' })).toBeTruthy();
  enabled = true;
  fireEvent.click(screen.getByRole('button', { name: '刷新文件列表' }));
  await screen.findByRole('button', { name: '草稿' });
  expect(await screen.findByRole('complementary', { name: '文件资源管理器' })).toBeTruthy();
});
