import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FilesPage from './FilesPage';

vi.mock('../../shared/agent/OfficePreview', () => ({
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
vi.mock('@keeco/shared/api', () => ({ apiQuery: request }));
vi.mock('../guestAccess', () => ({ useSignedIn: () => true, GuestAccessEmpty: () => null }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated' }),
  useAuthChallenge: () => ({ requestLogin: vi.fn() })
}));
vi.mock('@keeco/shared/hooks', () => ({
  useKnowledgeBases: () => ({
    data: [{ id: 'team-base', name: '团队资料库', itemCount: 2 }],
    isLoading: false,
    error: null,
    refetch: vi.fn()
  }),
  useMatters: () => ({
    data: { data: [{ matterId: 'result', title: '任务成果' }] },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  })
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
async function doubleClick(target: HTMLElement | Promise<HTMLElement>) {
  const element = await target;
  await act(async () => {
    fireEvent.doubleClick(element);
  });
}
function BrowserHarness() {
  const location = useLocation();
  return (
    <>
      <FilesPage />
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
  it('keeps the same sidebar mounted across personal, team and results views', async () => {
    render(
      <MemoryRouter initialEntries={['/files']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    const sidebar = screen.getByRole('navigation', { name: '工作空间位置' });
    const navigation = within(sidebar);
    fireEvent.click(navigation.getByRole('button', { name: '共享资料' }));
    expect(screen.getByRole('navigation', { name: '工作空间位置' })).toBe(sidebar);
    expect(navigation.getByRole('button', { name: '共享资料' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(screen.getByRole('button', { name: '团队资料库' })).toBeTruthy();
    fireEvent.click(navigation.getByRole('button', { name: '工作成果' }));
    expect(screen.getByRole('navigation', { name: '工作空间位置' })).toBe(sidebar);
    expect(navigation.getByRole('button', { name: '工作成果' }).getAttribute('aria-current')).toBe(
      'page'
    );
    expect(screen.getByRole('button', { name: '任务成果' })).toBeTruthy();
    let finishLoading!: (value: unknown) => void;
    request.mockReturnValueOnce(
      new Promise((resolve) => {
        finishLoading = resolve;
      })
    );
    fireEvent.click(navigation.getByRole('button', { name: '我的文件' }));
    expect(screen.getByText('正在加载文件…')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: '工作空间位置' })).toBe(sidebar);
    finishLoading({
      data: [entry('folder', 'folder', '项目资料')],
      ancestors: [],
      hasMore: false,
      directoriesReady: true
    });
    await screen.findByRole('button', { name: /^项目资料$/ });
    expect(screen.getByRole('navigation', { name: '工作空间位置' })).toBe(sidebar);
    expect(navigation.getByRole('button', { name: '我的文件' }).getAttribute('aria-current')).toBe(
      'page'
    );
  });
  it('defaults to folder tiles and preserves list mode while navigating', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/files']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    expect(container.querySelector('.file-system-entries[data-layout="grid"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '列表视图' }));
    expect(container.querySelector('.file-system-entries[data-layout="list"]')).toBeTruthy();
    await doubleClick(screen.getByRole('button', { name: /^项目资料$/ }));
    await screen.findByRole('button', { name: /^调研报告$/ });
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    await doubleClick(screen.getByRole('button', { name: /^调研报告$/ }));
    await screen.findByLabelText('文档渲染器');
    fireEvent.click(screen.getByRole('button', { name: '返回文件列表' }));
    expect(screen.getByRole('button', { name: '列表视图' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '文件夹路径' })).getByRole('button', {
        name: '我的文件'
      })
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    await waitFor(() =>
      expect(screen.getByLabelText('页面地址').textContent).toBe('/files?layout=list')
    );
  });
  it('keeps the directory tree visible while opening a document in the shared editor', async () => {
    render(
      <MemoryRouter initialEntries={['/files']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await doubleClick(screen.findByRole('button', { name: /^项目资料$/ }));
    await doubleClick(screen.findByRole('button', { name: /^调研报告$/ }));
    expect((await screen.findByLabelText('文档渲染器')).getAttribute('data-document-id')).toBe(
      'doc'
    );
    expect(screen.getByRole('tree', { name: '我的文件' })).toBeTruthy();
    expect(await screen.findByRole('treeitem', { name: '调研报告' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '文件详情' })).toBeNull();
    expect(screen.queryByRole('button', { name: '详情' })).toBeNull();
    const destination = '/files?folderId=folder';
    expect(screen.getByLabelText('页面地址').textContent).toBe(destination);
    expect(request.mock.calls.some(([, options]) => options.query?.parentId === 'folder')).toBe(
      true
    );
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
      <MemoryRouter initialEntries={['/files']}>
        <BrowserHarness />
      </MemoryRouter>
    );
    await doubleClick(screen.findByRole('button', { name: /^项目资料$/ }));
    await screen.findByRole('button', { name: /^调研报告$/ });
    expect(screen.queryByRole('button', { name: '上一级文件夹' })).toBeNull();
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '文件夹路径' })).getByRole('button', {
        name: '我的文件'
      })
    );
    await screen.findByRole('button', { name: /^项目资料$/ });
    await waitFor(() => expect(screen.queryByRole('button', { name: /^调研报告$/ })).toBeNull());
    await waitFor(() => expect(screen.getByLabelText('页面地址').textContent).toBe('/files'));
  });
});

it('keeps the original files workspace while requesting the document filter', async () => {
  render(
    <MemoryRouter initialEntries={['/files?type=document&layout=list']}>
      <BrowserHarness />
    </MemoryRouter>
  );
  await screen.findByRole('navigation', { name: '工作空间位置' });
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      '/api/v1/files',
      expect.objectContaining({ query: expect.objectContaining({ type: 'document' }) })
    )
  );
  expect(screen.getByRole('button', { name: '新建文档' })).toBeTruthy();
});
