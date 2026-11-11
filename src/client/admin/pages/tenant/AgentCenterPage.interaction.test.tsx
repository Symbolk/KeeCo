// @vitest-environment jsdom

import { App } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const { navigate, tableProps, agentState } = vi.hoisted(() => ({
  navigate: vi.fn(),
  tableProps: { current: undefined as AgentTableProps | undefined },
  agentState: { sourceKind: 'git' }
}));

interface AgentTableColumn {
  key?: string;
  disable?: boolean;
  fixed?: 'left' | 'right';
  render?: (dom: unknown, item: { id: string; name: string }) => ReactNode;
}

interface AgentTableProps {
  columns?: AgentTableColumn[];
  columnsStateKey?: string;
  dataSource?: Array<{ id: string; name: string }>;
  onRow?: (item: { id: string; name: string }) => { onClick?: () => void };
}

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => navigate,
    useSearchParams: () => [new URLSearchParams(), vi.fn()]
  };
});

vi.mock('../../routing', async () => {
  const actual = await vi.importActual<typeof import('../../routing')>('../../routing');
  return {
    ...actual,
    useAdminRouteQuery: () => ({
      tid: 'tenant-1',
      team: '',
      request: '',
      span: '',
      section: '',
      host: ''
    })
  };
});

vi.mock('@keeco/shared/hooks', () => ({
  useAgents: () => ({
    data: [
      {
        id: 'agent-1',
        name: 'OpenClaw',
        description: '',
        sourceKind: agentState.sourceKind,
        version: 1
      }
    ],
    error: null,
    isLoading: false,
    refetch: vi.fn()
  }),
  useAgentReleaseCatalog: () => ({ data: [], error: null, isLoading: false }),
  useTenantAgentGrants: () => ({ data: [], error: null, isLoading: false })
}));
vi.mock('@keeco/plugins/builtin/agents/client/hooks/catalog', () => ({
  useAgents: () => ({
    data: [
      {
        id: 'agent-1',
        name: 'OpenClaw',
        description: '',
        sourceKind: agentState.sourceKind,
        version: 1
      }
    ],
    error: null,
    isLoading: false,
    refetch: vi.fn()
  }),
  useAgentReleaseCatalog: () => ({ data: [], error: null, isLoading: false }),
  useTenantAgentGrants: () => ({ data: [], error: null, isLoading: false })
}));
vi.mock('@keeco/plugins/builtin/authoring/client/hooks/agentLifecycle', () => ({
  useAgents: () => ({
    data: [
      {
        id: 'agent-1',
        name: 'OpenClaw',
        description: '',
        sourceKind: agentState.sourceKind,
        version: 1
      }
    ],
    error: null,
    isLoading: false,
    refetch: vi.fn()
  }),
  useAgentReleaseCatalog: () => ({ data: [], error: null, isLoading: false }),
  useTenantAgentGrants: () => ({ data: [], error: null, isLoading: false })
}));

vi.mock('./agents/components/AgentGrantCreatePanel', () => ({
  AgentGrantCreatePanel: () => <div>首次授权表单</div>
}));

vi.mock('@keeco/components/advanced', async () => {
  const actual = await vi.importActual<typeof import('@keeco/components/advanced')>(
    '@keeco/components/advanced'
  );
  return {
    ...actual,
    DataProTable: (props: AgentTableProps) => {
      tableProps.current = props;
      const item = props.dataSource?.[0];
      if (!item) return null;
      const row = props.onRow?.(item);
      const name = props.columns
        ?.find((column) => column.key === 'name')
        ?.render?.(undefined, item);
      const actions = props.columns
        ?.find((column) => column.key === 'actions')
        ?.render?.(undefined, item);
      return (
        <div data-testid="agent-row" onClick={row?.onClick}>
          {name}
          {actions}
        </div>
      );
    }
  };
});

vi.mock('../../components/DataTable', () => ({
  TableActionGroup: ({ actions }: { actions: Array<{ label: string; onClick: () => void }> }) => (
    <>
      {actions.map((action) => (
        <button key={action.label} onClick={action.onClick}>
          {action.label}
        </button>
      ))}
    </>
  )
}));

import AgentCenterPage from './AgentCenterPage';

beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  tableProps.current = undefined;
  agentState.sourceKind = 'git';
});

describe('AgentCenterPage interactions', () => {
  it('无授权记录的原生智能体也能打开首次授权入口', async () => {
    agentState.sourceKind = 'native';
    render(
      <App>
        <AgentCenterPage />
      </App>
    );
    fireEvent.click(screen.getByRole('button', { name: '使用范围' }));
    expect(await screen.findByText('首次授权表单')).toBeTruthy();
  });

  it('始终显示并固定编辑操作列', () => {
    render(
      <App>
        <AgentCenterPage />
      </App>
    );

    expect(tableProps.current?.columnsStateKey).toBe('tenant-agent-center-v2');
    expect(tableProps.current?.columns?.find((column) => column.key === 'actions')).toMatchObject({
      disable: true,
      fixed: 'right'
    });
    expect(screen.getByRole('button', { name: '使用范围' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '模型请求' })).toBeTruthy();
  });

  it('从名称进入对应来源的编辑页', () => {
    navigate.mockClear();
    render(
      <App>
        <AgentCenterPage />
      </App>
    );

    fireEvent.click(screen.getByRole('button', { name: 'OpenClaw' }));

    expect(navigate).toHaveBeenCalledWith('/tenant/agent/git-studio?tid=tenant-1&id=agent-1');
  });

  it('点击已发布智能体列表行不会进入 Studio', () => {
    navigate.mockClear();
    render(
      <App>
        <AgentCenterPage />
      </App>
    );

    fireEvent.click(screen.getByTestId('agent-row'));

    expect(navigate).not.toHaveBeenCalled();
  });
});
