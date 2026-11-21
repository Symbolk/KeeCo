import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeBase } from '@keeco/shared/api/types/knowledge';
import KnowledgeHubPage from './KnowledgeHubPage';

const sharedMock = vi.hoisted(() => ({
  useKnowledgeBase: vi.fn(),
  useKnowledgeBases: vi.fn(),
  useCreateKnowledgeBase: vi.fn(),
  useKnowledgeDocuments: vi.fn(),
  useKnowledgeWorkflowUsage: vi.fn()
}));

const state = vi.hoisted(() => ({
  signedIn: true,
  permissions: new Set<string>(),
  knowledgeAvailable: true,
  readOnly: false
}));

vi.mock('@keeco/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: state.signedIn ? 'authenticated' : 'unauthenticated',
      user: { name: 'Tester', tenantId: 'tenant-1' }
    }),
    useCan: (perm: string) => state.permissions.has(perm)
  };
});

vi.mock('@keeco/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/hooks')>();
  return {
    ...actual,
    useKnowledgeBase: sharedMock.useKnowledgeBase,
    useKnowledgeBases: sharedMock.useKnowledgeBases,
    useCreateKnowledgeBase: sharedMock.useCreateKnowledgeBase,
    useKnowledgeDocuments: sharedMock.useKnowledgeDocuments,
    useKnowledgeWorkflowUsage: sharedMock.useKnowledgeWorkflowUsage
  };
});
vi.mock('@keeco/plugins/knowledge/client/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/plugins/knowledge/client/hooks')>();
  return {
    ...actual,
    useKnowledgeBase: sharedMock.useKnowledgeBase,
    useKnowledgeBases: sharedMock.useKnowledgeBases,
    useCreateKnowledgeBase: sharedMock.useCreateKnowledgeBase,
    useKnowledgeDocuments: sharedMock.useKnowledgeDocuments,
    useKnowledgeWorkflowUsage: sharedMock.useKnowledgeWorkflowUsage
  };
});

vi.mock('../../../shared/host/useHostFeature', () => ({
  useHostFeature: () => state.knowledgeAvailable
}));

vi.mock('../../../shared/hooks/useFileReadOnlyPresentation', () => ({
  useFileReadOnlyPresentation: () => state.readOnly
}));

vi.mock('@keeco/components/advanced/auth/GuestAccess', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@keeco/components/advanced/auth/GuestAccess')>();
  return {
    ...actual,
    GuestAccessEmpty: ({ description }: { description: string }) => <div>{description}</div>
  };
});

vi.mock('@keeco/shared/auth/useSignedIn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/useSignedIn')>();
  return { ...actual, useSignedIn: () => state.signedIn };
});

function baseFixture(overrides: Partial<KnowledgeBase> = {}): KnowledgeBase {
  return {
    id: 'kb-1',
    tenantId: 'tenant-1',
    ownerUserId: undefined,
    name: '产品手册',
    description: '对外产品的使用手册',
    kind: 'vector',
    config: {},
    visibility: 'tenant',
    engineType: 'ragflow',
    engineDatasetId: 'ds-1',
    engineConfig: {},
    status: 'ready',
    itemCount: 12,
    enabled: true,
    createdAt: '2026-08-01T08:00:00Z',
    updatedAt: '2026-11-10T09:20:00Z',
    ...overrides
  };
}

function documentFixture() {
  return {
    id: 'doc-1',
    tenantId: 'tenant-1',
    knowledgeBaseId: 'kb-1',
    name: 'manual.md',
    mimeType: 'text/markdown',
    sizeBytes: 2048,
    checksum: 'sha256:abc',
    uploaderUserId: 'user-1',
    status: 'indexed',
    parseProgress: 100,
    engineDocumentId: 'engine-doc-1',
    createdAt: '2026-08-20T08:00:00Z',
    updatedAt: '2026-08-20T08:01:00Z'
  };
}

function renderKnowledgeHub(path = '/knowledge') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <KnowledgeHubPage />
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

describe('KnowledgeHubPage', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    state.signedIn = true;
    state.permissions = new Set(['workspace.content.manage']);
    state.knowledgeAvailable = true;
    state.readOnly = false;
    sharedMock.useKnowledgeBase.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useKnowledgeBases.mockImplementation(
      (scope: 'self' | 'tenant', options?: { enabled?: boolean }) => ({
        data:
          options?.enabled === false
            ? undefined
            : scope === 'tenant'
              ? [baseFixture()]
              : [
                  baseFixture({
                    id: 'kb-2',
                    name: '我的笔记',
                    visibility: 'private',
                    itemCount: 6
                  })
                ],
        isLoading: false,
        error: null,
        refetch: vi.fn()
      })
    );
    sharedMock.useCreateKnowledgeBase.mockReturnValue({ mutateAsync: vi.fn() });
    sharedMock.useKnowledgeDocuments.mockReturnValue({
      data: [documentFixture()],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useKnowledgeWorkflowUsage.mockReturnValue({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renders the merged accessible listing with columns, subtitles and content counts', () => {
    renderKnowledgeHub();
    expect(screen.queryByRole('heading', { name: '可访问的知识库' })).toBeNull();
    expect(screen.getByText('产品手册')).toBeTruthy();
    expect(screen.getByText('我的笔记')).toBeTruthy();
    expect(screen.getByText('来源')).toBeTruthy();
    expect(screen.getByText('最近更新')).toBeTruthy();
    expect(screen.getByText('内容')).toBeTruthy();
    expect(screen.getAllByText('团队知识库').length).toBeGreaterThan(0);
    expect(screen.getByText('个人知识库')).toBeTruthy();
    expect(screen.getByText('我的知识库')).toBeTruthy();
    expect(screen.getAllByText('12 份').length).toBeGreaterThan(0);
    expect(screen.getAllByText('6 份').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('搜索知识库').length).toBeGreaterThan(0);
  });

  it('shows the create action for signed-in users', () => {
    renderKnowledgeHub();
    expect(screen.getByRole('button', { name: '新建知识库' })).toBeTruthy();
  });

  it('places the authorized create action in the empty knowledge catalog', async () => {
    sharedMock.useKnowledgeBases.mockReturnValue({ data: [], isLoading: false, error: null });
    renderKnowledgeHub();
    const create = screen.getByRole('button', { name: '新建知识库' });
    expect(create.closest('.content-state--fill')).toBeTruthy();
    expect(screen.queryByRole('list', { name: '文件列表' })).toBeNull();
    fireEvent.click(create);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('shows the guest empty state before sign-in', () => {
    state.signedIn = false;
    renderKnowledgeHub();
    expect(screen.getByText('登录后查看知识库')).toBeTruthy();
    expect(screen.queryByText('产品手册')).toBeNull();
    expect(screen.queryByRole('button', { name: '新建知识库' })).toBeNull();
  });

  it('shows the host-unavailable empty state when the knowledge feature is off', () => {
    state.knowledgeAvailable = false;
    renderKnowledgeHub();
    expect(
      screen.getByText('当前设备尚未接入团队知识库').closest('.content-state--fill')
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: '新建知识库' })).toBeNull();
    expect(screen.queryByText('产品手册')).toBeNull();
  });

  it('opens the detail view for a listed base', () => {
    renderKnowledgeHub('/knowledge?id=kb-1');
    expect(screen.getByRole('heading', { name: '产品手册' })).toBeTruthy();
    expect(screen.getByText('manual.md')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回知识库' }));
    expect(screen.queryByRole('heading', { name: '可访问的知识库' })).toBeNull();
  });

  it('falls back to the detail query for an unlisted base deep link', () => {
    sharedMock.useKnowledgeBases.mockImplementation(() => ({
      data: [],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    }));
    sharedMock.useKnowledgeBase.mockImplementation(
      (scope: string, id: string, options?: { enabled?: boolean }) => {
        expect(scope).toBe('self');
        void id;
        void options;
        return { data: baseFixture({ visibility: 'private' }), isLoading: false, error: null };
      }
    );
    renderKnowledgeHub('/knowledge?id=kb-9&scope=self');
    expect(sharedMock.useKnowledgeBase).toHaveBeenCalledWith('self', 'kb-9', {
      enabled: true
    });
    expect(screen.getByText('manual.md')).toBeTruthy();
  });

  it('surfaces a retry notice when only one scope fails', () => {
    sharedMock.useKnowledgeBases.mockImplementation((scope: 'self' | 'tenant') => ({
      data: scope === 'tenant' ? [baseFixture()] : [],
      isLoading: false,
      error: scope === 'self' ? new Error('不可用') : null,
      refetch: vi.fn()
    }));
    renderKnowledgeHub();
    expect(screen.getByText('产品手册')).toBeTruthy();
    expect(screen.getByText('部分知识库暂时无法加载')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
  });
});
