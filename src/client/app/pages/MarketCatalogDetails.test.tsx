import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketDetailBack } from './MarketDetailBack';
import MarketAgentDetailPage from './MarketAgentDetailPage';
import MarketWorkflowDetailPage from './MarketWorkflowDetailPage';

vi.mock('../guestAccess', () => ({ useSignedIn: () => true, GuestAccessEmpty: () => null }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { tenantId: 'tenant' } }) }));
vi.mock('../../shared/hooks/agentLifecycle', () => ({
  useSelfAgentPlugins: () => ({ data: [], isLoading: false })
}));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  pluginMarketApi: {
    listEnterpriseCatalog: async ({ cursor }: { cursor?: string }) =>
      cursor
        ? {
            items: [
              {
                product: {
                  packageKey: 'office',
                  sourceNamespace: 'enterprise',
                  name: '文档工具',
                  summary: '读写文档',
                  publisher: 'KeeCo'
                }
              }
            ]
          }
        : { items: [], nextCursor: 'second-page' }
  }
}));
vi.mock('@keeco/shared/hooks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/hooks')>()),
  useSelfSkills: () => ({
    data: [
      { id: 'document-review', name: '资料核对', description: '核对参考资料', status: 'active' }
    ],
    isLoading: false
  }),
  useAgentCatalog: () => ({
    data: [
      {
        id: 'agent-1',
        key: 'document-assistant',
        name: '文档助手',
        description: '核对资料并整理文档。',
        subtitle: '',
        tags: ['文档'],
        listTags: [],
        plugins: ['office'],
        availableSkills: ['document-review'],
        publisher: '工作团队',
        releaseVersion: '2',
        updatedAt: '2026-10-08T00:00:00Z',
        usageCount: 4
      }
    ],
    isLoading: false
  }),
  useSelfWorkflows: () => ({
    data: [
      {
        id: 'flow-1',
        name: '资料审核',
        description: '汇总资料后审核。',
        version: 3,
        releaseStatus: 'stable',
        graph: {
          nodeCount: 3,
          kinds: [
            { kind: 'Start', count: 1 },
            { kind: 'ModelCall', count: 1 },
            { kind: 'End', count: 1 }
          ]
        }
      }
    ],
    isLoading: false
  })
}));
function Location() {
  const location = useLocation();
  return (
    <output data-testid="destination">
      {location.pathname}
      {location.search}
      {JSON.stringify(location.state)}
    </output>
  );
}
afterEach(cleanup);
describe('market catalog details', () => {
  it('shows agent metadata and resources, and launches only from its explicit use action', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/market/agents/detail?id=agent-1']}>
          <MarketAgentDetailPage />
          <Location />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole('heading', { name: '文档助手' })).toBeTruthy();
    expect(screen.getByText('核对资料并整理文档。')).toBeTruthy();
    expect(screen.getByText('document-assistant', { selector: '.asset-identifier' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '能力与资源' }));
    expect(screen.getByRole('region', { name: '关联插件' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '查看资料核对' }).getAttribute('href')).toBe(
      '/market/skill?id=document-review'
    );
    expect(
      screen.getByRole('button', { name: '使用智能体' }).closest('.market-skill-hero')
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '使用智能体' }));
    expect(screen.getByTestId('destination').textContent).toContain('/session');
    expect(screen.getByTestId('destination').textContent).toContain('agent-1');
  });
  it('loads later plugin pages and returns from a linked resource to the capability tab', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/market/agents/detail?id=agent-1&tab=capabilities']}>
          <Routes>
            <Route path="/market/agents/detail" element={<MarketAgentDetailPage />} />
            <Route path="/market/plugin" element={<MarketDetailBack onBack={() => {}} />} />
          </Routes>
          <Location />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const pluginLink = await screen.findByRole('link', { name: '查看文档工具' });
    expect(pluginLink.getAttribute('href')).toBe('/market/plugin?id=office&sourceId=enterprise');
    fireEvent.click(pluginLink);
    expect(screen.getByTestId('destination').textContent).toContain(
      '/market/plugin?id=office&sourceId=enterprise'
    );
    fireEvent.click(screen.getByRole('button', { name: '返回上一详情' }));
    expect(screen.getByRole('tab', { name: '能力与资源' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(screen.getByRole('link', { name: '查看资料核对' })).toBeTruthy();
  });
  it('shows workflow structure before opening its editor', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter initialEntries={['/market/workflows/detail?id=flow-1']}>
          <MarketWorkflowDetailPage />
          <Location />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole('heading', { name: '资料审核' })).toBeTruthy();
    expect(screen.getAllByText('汇总资料后审核。')).toHaveLength(1);
    expect(screen.getByText('flow-1', { selector: '.asset-identifier' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '流程构成' }));
    expect(screen.getByRole('tabpanel', { name: '流程构成' }).textContent).toContain('1 个');
    expect(screen.getByRole('tabpanel', { name: '流程构成' }).textContent).toContain('大模型调用');
    fireEvent.click(screen.getByRole('button', { name: '打开编排' }));
    expect(screen.getByTestId('destination').textContent).toContain('/market/workflow?id=flow-1');
  });
});
