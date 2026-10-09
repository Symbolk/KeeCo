import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MarketAgentDetailPage from './MarketAgentDetailPage';
import MarketWorkflowDetailPage from './MarketWorkflowDetailPage';

vi.mock('../guestAccess', () => ({ useSignedIn: () => true, GuestAccessEmpty: () => null }));
vi.mock('@tlaic/shared/hooks', () => ({
  useAgentCatalog: () => ({
    data: [
      {
        id: 'agent-1',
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
      <MemoryRouter initialEntries={['/market/agents/detail?id=agent-1']}>
        <MarketAgentDetailPage />
        <Location />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: '文档助手' })).toBeTruthy();
    expect(screen.getByText('核对资料并整理文档。')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '能力与资源' }));
    expect(screen.getByText('office')).toBeTruthy();
    expect(screen.getByText('document-review')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '使用智能体' }));
    expect(screen.getByTestId('destination').textContent).toContain('/session');
    expect(screen.getByTestId('destination').textContent).toContain('agent-1');
  });
  it('shows workflow structure before opening its editor', () => {
    render(
      <MemoryRouter initialEntries={['/market/workflows/detail?id=flow-1']}>
        <MarketWorkflowDetailPage />
        <Location />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: '资料审核' })).toBeTruthy();
    expect(screen.getAllByText('汇总资料后审核。')).toHaveLength(1);
    fireEvent.click(screen.getByRole('tab', { name: '流程构成' }));
    expect(screen.getByRole('tabpanel', { name: '流程构成' }).textContent).toContain('1 个');
    expect(screen.getByRole('tabpanel', { name: '流程构成' }).textContent).toContain('大模型调用');
    fireEvent.click(screen.getByRole('button', { name: '打开编排' }));
    expect(screen.getByTestId('destination').textContent).toContain('/market/workflow?id=flow-1');
  });
});
