import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  KnowledgeBase,
  KnowledgeDocument,
  KnowledgeWorkflowUsage
} from '@keeco/shared/api/types/knowledge';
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
  permissions: new Set<string>()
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
vi.mock('@keeco/plugins/builtin/knowledge/client/hooks', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@keeco/plugins/builtin/knowledge/client/hooks')>();
  return {
    ...actual,
    useKnowledgeBase: sharedMock.useKnowledgeBase,
    useKnowledgeBases: sharedMock.useKnowledgeBases,
    useCreateKnowledgeBase: sharedMock.useCreateKnowledgeBase,
    useKnowledgeDocuments: sharedMock.useKnowledgeDocuments,
    useKnowledgeWorkflowUsage: sharedMock.useKnowledgeWorkflowUsage
  };
});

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
    itemCount: 2,
    enabled: true,
    createdAt: '2026-08-01T08:00:00Z',
    updatedAt: '2026-08-20T10:00:00Z',
    ...overrides
  };
}

function documentFixture(): KnowledgeDocument {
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

function usageFixture(): KnowledgeWorkflowUsage[] {
  return [{ workflowId: 'wf-1', name: '客服问答工作流', version: 3, source: 'input' }];
}

function renderKnowledgeHub(path = '/knowledge?scope=tenant') {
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
    sharedMock.useKnowledgeBase.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useKnowledgeBases.mockReturnValue({
      data: [
        baseFixture(),
        baseFixture({ id: 'kb-2', name: '内部制度', kind: 'fulltext', itemCount: 1 })
      ],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useCreateKnowledgeBase.mockReturnValue({ mutateAsync: vi.fn() });
    sharedMock.useKnowledgeDocuments.mockReturnValue({
      data: [documentFixture()],
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    sharedMock.useKnowledgeWorkflowUsage.mockReturnValue({
      data: usageFixture(),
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

  it('keeps its navigation mounted across scope and detail switches and preserves list layout', () => {
    const { container } = renderKnowledgeHub('/knowledge?scope=self&layout=list');
    const sidebar = screen.getByRole('navigation', { name: '知识库分类' });
    expect(container.querySelector('.knowledge-entries')?.getAttribute('data-layout')).toBe('list');
    fireEvent.click(screen.getByRole('button', { name: '团队知识库' }));
    fireEvent.click(screen.getByRole('button', { name: /^产品手册/ }));
    expect(screen.getByRole('navigation', { name: '知识库分类' })).toBe(sidebar);
    expect(screen.getByText('manual.md')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '团队知识库，返回根目录' }));
    expect(container.querySelector('.knowledge-entries')?.getAttribute('data-layout')).toBe('list');
  });
  it('renders tenant knowledge base cards with name and document count', () => {
    const { container } = renderKnowledgeHub();

    expect(screen.getAllByText('产品手册').length).toBeGreaterThan(0);
    expect(screen.getByText('内部制度')).toBeTruthy();
    expect(screen.getByText('2 篇文档')).toBeTruthy();
    expect(container.querySelectorAll('.knowledge-entry')).toHaveLength(2);
  });

  it('hides the create action without workspace.content.manage on the tenant surface', () => {
    state.permissions = new Set();
    renderKnowledgeHub();

    expect(screen.queryByText('新建知识库')).toBeNull();
  });

  it('shows the create action on the self surface without extra permission', () => {
    state.permissions = new Set();
    renderKnowledgeHub();

    fireEvent.click(screen.getByRole('button', { name: '我的知识库' }));
    expect(screen.getByText('新建知识库')).toBeTruthy();
  });

  it('shows the guest empty state before sign-in', () => {
    state.signedIn = false;
    renderKnowledgeHub();

    expect(screen.getByText('登录后查看知识库')).toBeTruthy();
    expect(screen.queryByText('产品手册')).toBeNull();
  });

  it('opens the detail view with documents, settings and workflow usage', async () => {
    renderKnowledgeHub('/knowledge?scope=tenant&id=kb-1');

    expect(screen.getAllByText('产品手册').length).toBeGreaterThan(0);
    expect(screen.queryByText('返回')).toBeNull();
    expect(screen.queryByText('使用此知识库对话')).toBeNull();
    expect(document.querySelector('.knowledge-detail-header')?.textContent).not.toContain(
      '删除知识库'
    );
    expect(screen.getByText('manual.md')).toBeTruthy();
    expect(screen.getByText('已索引')).toBeTruthy();
    const chunkButton = screen.getByText('切片').closest('button');
    const deleteButton = screen.getByText('删除').closest('button');
    expect(chunkButton?.className).toContain('ant-btn-text');
    expect(chunkButton?.className).toContain('ant-btn-color-primary');
    expect(deleteButton?.className).toContain('ant-btn-text');
    expect(deleteButton?.className).toContain('ant-btn-color-dangerous');
    expect(deleteButton?.className).not.toContain('ant-btn-dangerous');

    fireEvent.click(screen.getByText('接入的工作流'));
    expect(await screen.findByText('客服问答工作流')).toBeTruthy();
    expect(screen.getByText('节点输入引用')).toBeTruthy();
    expect(screen.getByText('打开编排')).toBeTruthy();

    fireEvent.click(screen.getByText('设置'));
    expect(screen.getByText('基本信息')).toBeTruthy();
    expect(screen.getByText('检索引擎')).toBeTruthy();
    expect(screen.queryByText('引擎绑定')).toBeNull();
    expect(screen.getByText('危险操作')).toBeTruthy();
    expect(screen.getByText('删除知识库')).toBeTruthy();

    fireEvent.click(screen.getByText('检索测试'));
    expect(screen.getByPlaceholderText('例如：退货需要哪些材料？')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '输入问题开始检索' })).toBeTruthy();
  });

  it('opens a private citation outside the first list page with the correct scope', () => {
    state.permissions = new Set();
    sharedMock.useKnowledgeBases.mockReturnValue({ data: [], isLoading: false, error: null });
    sharedMock.useKnowledgeBase.mockReturnValue({
      data: baseFixture({ visibility: 'private', ownerUserId: 'user-1' }),
      isLoading: false,
      error: null
    });
    renderKnowledgeHub('/knowledge?id=kb-1&scope=self');
    expect(sharedMock.useKnowledgeBase).toHaveBeenCalledWith('self', 'kb-1', { enabled: true });
    expect(screen.getAllByText('产品手册').length).toBeGreaterThan(0);
    expect(screen.getByText('manual.md')).toBeTruthy();
  });
});
