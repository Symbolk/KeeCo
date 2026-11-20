import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ExternalAgentAvailability } from '@keeco/contracts';
import {
  ExternalAgentsCatalog,
  matchesExternalAgent,
  useExternalAgentDirectory
} from './ExternalAgentsCatalog';

const mocks = vi.hoisted(() => ({
  inventory: {
    data: undefined as unknown,
    loading: false,
    settled: true,
    error: undefined as string | undefined
  },
  execution: {
    data: undefined as unknown,
    loading: false,
    settled: true,
    error: undefined as string | undefined
  },
  refresh: vi.fn(),
  catalog: vi.fn(),
  readSwitch: vi.fn(),
  setSwitch: vi.fn()
}));
vi.mock('@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents', () => ({
  useExternalAgents: (enabled: boolean, view?: string) => ({
    ...(view === 'installation'
      ? mocks.inventory
      : enabled
        ? mocks.execution
        : { data: undefined, loading: false, settled: true }),
    refresh: mocks.refresh
  })
}));
vi.mock('@keeco/shared/hooks', () => ({ useSelfModels: () => ({ data: [] }) }));
vi.mock('../../permissions/nativeAgentCatalog', () => ({ loadNativeAgentCatalog: mocks.catalog }));
vi.mock('@keeco/shared/api/client', () => ({
  apiGet: mocks.readSwitch,
  apiCommand: mocks.setSwitch
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { kind: 'local-owner', ownerId: 'owner' } })
}));
const codex: ExternalAgentAvailability = {
  provider: 'codex',
  name: 'Codex',
  aliases: ['codex'],
  installed: true,
  available: false,
  state: 'connection-required',
  authentication: 'not-checked',
  message: '',
  installationUrl: 'https://example.com/codex',
  connectionProtocol: 'Codex App Server'
};
const kimi: ExternalAgentAvailability = {
  ...codex,
  provider: 'kimi-work',
  name: 'Kimi Work',
  aliases: ['kimi'],
  state: 'unsupported',
  connectionProtocol: undefined
};
function Location() {
  const location = useLocation();
  return <output aria-label="navigation">{JSON.stringify(location)}</output>;
}
function AgentDirectory({
  search,
  installedOnly,
  management
}: {
  search: string;
  installedOnly: boolean;
  management: boolean;
}) {
  const location = useLocation();
  const directory = useExternalAgentDirectory(
    true,
    new URLSearchParams(location.search).has('external')
  );
  const agents = directory.records?.filter(
    (agent) => (!installedOnly || agent.installed) && matchesExternalAgent(agent, search)
  );
  return (
    <ExternalAgentsCatalog
      directory={directory}
      agents={agents}
      context={(pluginFocus) => ({ pluginFocus, pluginScroll: 0 })}
      management={management}
    />
  );
}
function mount({
  path = '/market/agents',
  search = '',
  installedOnly = false,
  management = false
} = {}) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ConfigProvider theme={{ token: { motion: false } }}>
        <MemoryRouter initialEntries={[path]}>
          <AgentDirectory search={search} installedOnly={installedOnly} management={management} />
          <Location />
        </MemoryRouter>
      </ConfigProvider>
    </QueryClientProvider>
  );
}
async function menu(name = 'Codex') {
  fireEvent.click(screen.getByRole('button', { name: `${name}的更多操作` }));
  return screen.findByRole('menu');
}
beforeEach(() => {
  mocks.inventory.data = { agents: [codex, kimi] };
  mocks.inventory.error = undefined;
  mocks.execution.data = {
    agents: [{ ...codex, available: true, state: 'available', authentication: 'signed-in' }, kimi]
  };
  mocks.execution.error = undefined;
  mocks.refresh.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('browses without management controls, opens a detail, and uses the shared session entry', async () => {
  mount();
  expect(screen.getByText('已安装 · 未检查连接')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '检查连接' })).toBeNull();
  expect(mocks.setSwitch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('link', { name: /Codex.*已安装/ }));
  expect(await screen.findByRole('heading', { name: 'Codex' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('tab')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '立即试用' }));
  await waitFor(() =>
    expect(screen.getByLabelText('navigation').textContent).toContain('external:codex')
  );
  expect(mocks.catalog).not.toHaveBeenCalled();
});
it('links to specific agent settings and preserves the detail return path', () => {
  mount({ path: '/market/agents?section=installed&search=Codex&external=codex' });
  expect(screen.getByRole('heading', { name: 'Codex' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  const location = JSON.parse(screen.getByLabelText('navigation').textContent!);
  expect(location.pathname).toBe('/market/agents');
  expect(new URLSearchParams(location.search).get('panel')).toBe('config');
  expect(new URLSearchParams(location.search).get('external')).toBe('codex');
  expect(new URLSearchParams(location.search).get('returnTo')).toContain('search=Codex');
  expect(mocks.setSwitch).not.toHaveBeenCalled();
});
it('keeps history-only agents non-executable and uses server-issued project references on explicit history access', async () => {
  const project = '019ad914-217a-7000-8000-000000000012';
  mocks.catalog.mockResolvedValue({ projectIds: [project], truncated: false });
  mount();
  const actions = await menu('Kimi Work');
  expect(
    within(actions).getByRole('menuitem', { name: '开始会话' }).getAttribute('aria-disabled')
  ).toBe('true');
  fireEvent.click(within(actions).getByRole('menuitem', { name: '查看项目与会话' }));
  await waitFor(() => expect(mocks.catalog).toHaveBeenCalledExactlyOnceWith('kimi-work'));
  await waitFor(() =>
    expect(JSON.parse(screen.getByLabelText('navigation').textContent ?? '{}')).toMatchObject({
      pathname: '/session',
      search: `?project=${project}`
    })
  );
});
it('keeps a failed history load actionable without leaving the list', async () => {
  mocks.catalog.mockRejectedValue(new Error('offline'));
  mount();
  fireEvent.click(within(await menu()).getByRole('menuitem', { name: '查看项目与会话' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByLabelText('navigation').textContent).toContain('/market/agents');
  fireEvent.click(within(await menu()).getByRole('menuitem', { name: '查看项目与会话' }));
  await waitFor(() => expect(mocks.catalog).toHaveBeenCalledTimes(2));
});
it('filters the real inventory and does not infer a protocol for a history-only provider', () => {
  mount({ search: 'kimi', installedOnly: true });
  expect(screen.getByText('Kimi Work')).toBeTruthy();
  expect(screen.queryByText('Codex')).toBeNull();
  expect(screen.getByText('本机')).toBeTruthy();
});
it('shows unsupported hosts without inventing an available agent', () => {
  mocks.inventory.data = undefined;
  mount();
  expect(screen.getByText('当前服务未提供桌面外部智能体运行能力。')).toBeTruthy();
  expect(screen.queryByText('Codex')).toBeNull();
});

it('switches the selected agent as a whole', async () => {
  mocks.readSwitch.mockResolvedValue({ enabled: false, revision: 2 });
  mount({ path: '/market/agents?external=codex&panel=config', management: true });
  const control = await screen.findByRole('switch', { name: '启用智能体' });
  await waitFor(() => expect((control as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(control);
  await waitFor(() =>
    expect(mocks.setSwitch).toHaveBeenCalledWith('/api/v1/external-agents/codex/enabled', {
      enabled: true,
      revision: 2
    })
  );
  expect(screen.queryByRole('region', { name: '访问权限' })).toBeNull();
});
