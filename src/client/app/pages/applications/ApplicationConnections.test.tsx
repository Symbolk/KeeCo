import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ApplicationMcpApprovalView } from '@keeco/contracts';
import { applicationsApi } from '@keeco/shared/api/applications';
import { ApiError } from '@keeco/shared/api/errors';
import {
  applicationFixture as fixture,
  applicationInstallationFixture as installation,
  applicationFixtureId as id
} from '@keeco/shared/test/application-fixtures';
import { ApplicationConnections } from './ApplicationConnections';
import { McpToolSelection } from './McpToolSelection';

vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: {
    connections: vi.fn(),
    mcpConfiguration: vi.fn(),
    mcpOptions: vi.fn(),
    mcpTools: vi.fn(),
    selectMcpTools: vi.fn(),
    inspectMcp: vi.fn(),
    configureMcp: vi.fn(),
    bindConnection: vi.fn(),
    unbindConnection: vi.fn(),
    revokeMcp: vi.fn(),
    retry: vi.fn()
  }
}));
const endpoint = 'http://127.0.0.1:18080/mcp';
const inspection = { url: endpoint, addresses: ['127.0.0.1'], privateNetwork: true };
const saved: ApplicationMcpApprovalView = {
  id: id(20),
  owner: installation.owner,
  installationId: installation.id,
  versionId: fixture.version.id,
  componentKey: 'remote',
  connectionKey: 'notes',
  artifactDigest: fixture.version.artifactDigest,
  subject: {
    tenantId: id(21),
    workspaceId: id(22),
    subjectId: installation.owner.id,
    subjectKind: 'user'
  },
  revision: 1,
  status: 'approved',
  transport: {
    kind: 'http',
    url: endpoint,
    addresses: inspection.addresses,
    allowPrivateNetwork: true
  },
  profile: '2026-07-28',
  tools: ['search'],
  createdAt: installation.createdAt,
  updatedAt: installation.updatedAt
};
let current: ApplicationMcpApprovalView | null;
beforeEach(() => {
  current = null;
  vi.mocked(applicationsApi.mcpTools).mockResolvedValue([]);
  vi.mocked(applicationsApi.connections).mockResolvedValue([]);
  vi.mocked(applicationsApi.mcpConfiguration).mockImplementation(async () => current);
  vi.mocked(applicationsApi.mcpOptions).mockResolvedValue({ programs: [] });
  vi.mocked(applicationsApi.inspectMcp).mockResolvedValue(inspection);
  vi.mocked(applicationsApi.configureMcp).mockImplementation(
    async () => (current = structuredClone(saved))
  );
  vi.mocked(applicationsApi.bindConnection).mockResolvedValue(installation);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount(currentInstallation = installation) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <ApplicationConnections
          installation={currentInstallation}
          version={fixture.version}
          scope={['applications', 'owner']}
        />
      </QueryClientProvider>
    </ConfigProvider>
  );
  return client;
}
async function select(label: string, option: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  const choices = await screen.findAllByText(option);
  fireEvent.click(
    choices.find((node) => node.classList.contains('ant-select-item-option-content'))!
  );
}
async function inspect() {
  fireEvent.change(await screen.findByRole('textbox', { name: '服务器地址' }), {
    target: { value: endpoint }
  });
  fireEvent.click(screen.getByRole('button', { name: '检查地址' }));
  await screen.findByText(/服务器地址已检查/);
}
it('keeps selected tool names compact while exposing full descriptions and saving tool names', async () => {
  const description =
    'Inspect the current authorized project and report its compilation profile. '.repeat(8);
  vi.mocked(applicationsApi.mcpTools).mockResolvedValue([
    { name: 'search', description },
    { name: 'inspect', description: 'Inspect project sources' }
  ]);
  vi.mocked(applicationsApi.selectMcpTools).mockResolvedValue(saved);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={client}>
      <McpToolSelection
        installation={installation}
        componentKey="remote"
        connectionKey="notes"
        approval={saved}
        scope={['applications', 'tool-selection']}
        requiredTools={['search']}
      />
    </QueryClientProvider>
  );
  const control = screen.getByRole('combobox', { name: '服务提供的工具' });
  await waitFor(() => expect((control as HTMLInputElement).disabled).toBe(false));
  expect(container.querySelector('.ant-select-selection-item')?.textContent).toBe('search');
  expect(screen.queryByText(description.trim())).toBeNull();
  fireEvent.mouseDown(control);
  const list = await screen.findByRole('listbox');
  const required = within(list).getByRole('option', { name: /^search/ });
  expect(required.getAttribute('aria-disabled')).toBe('true');
  expect(required.textContent).toContain(description);
  fireEvent.click(within(list).getByRole('option', { name: /^inspect/ }));
  fireEvent.click(screen.getByRole('button', { name: '保存工具范围' }));
  await waitFor(() =>
    expect(applicationsApi.selectMcpTools).toHaveBeenCalledWith(
      installation.id,
      'remote',
      installation.controlRevision,
      saved.revision,
      ['search', 'inspect']
    )
  );
  await waitFor(() => expect(applicationsApi.bindConnection).toHaveBeenCalledTimes(1));
  client.clear();
});
it('requires address inspection and private-network consent before saving, and never grants tools by saving', async () => {
  const client = mount();
  await screen.findByRole('textbox', { name: '服务器地址' });
  expect(applicationsApi.inspectMcp).not.toHaveBeenCalled();
  expect(applicationsApi.configureMcp).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '保存并连接' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  await inspect();
  await select('认证方式', 'Bearer Token');
  fireEvent.change(await screen.findByLabelText('访问密钥'), {
    target: { value: 'fixture-secret-never-cached' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await screen.findByText('请确认是否允许访问本机或局域网服务。');
  expect(applicationsApi.configureMcp).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: '允许此应用连接本机或局域网中的此服务' }));
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(applicationsApi.bindConnection).toHaveBeenCalledTimes(1));
  expect(applicationsApi.configureMcp).toHaveBeenCalledWith(installation.id, 'remote', {
    expectedInstallationRevision: installation.controlRevision,
    expectedRevision: null,
    transport: { kind: 'http', url: endpoint, addresses: ['127.0.0.1'], allowPrivateNetwork: true },
    profile: '2026-07-28',
    tools: ['search'],
    credentials: { authorization: 'Bearer fixture-secret-never-cached' }
  });
  expect(applicationsApi.bindConnection).toHaveBeenCalledWith(installation.id, {
    expectedRevision: installation.controlRevision,
    key: 'notes',
    authority: { service: 'keeco.mcp', reference: saved.id },
    configuration: {}
  });
  expect(screen.queryByLabelText('访问密钥')).toBeNull();
  expect(
    JSON.stringify(
      client
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data)
    )
  ).not.toContain('fixture-secret-never-cached');
  expect(
    JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state)
    )
  ).not.toContain('fixture-secret-never-cached');
});
it('keeps a binding failure visible after the saved form unmounts and retries without resubmitting credentials', async () => {
  vi.mocked(applicationsApi.bindConnection).mockRejectedValueOnce(new Error('offline'));
  mount();
  await inspect();
  await select('认证方式', '无需认证');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await screen.findByText(/配置已保存，连接未完成/);
  expect(screen.queryByRole('button', { name: '保存并连接' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '连接' }));
  await waitFor(() => expect(applicationsApi.bindConnection).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(/配置已保存，连接未完成/)).toBeNull());
  expect(applicationsApi.configureMcp).toHaveBeenCalledTimes(1);
});
it('invalidates checked addresses when the endpoint changes', async () => {
  mount();
  await inspect();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.change(screen.getByRole('textbox', { name: '服务器地址' }), {
    target: { value: 'https://example.com/other' }
  });
  expect(screen.queryByText(/服务器地址已检查/)).toBeNull();
  expect((screen.getByRole('button', { name: '保存并连接' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(applicationsApi.configureMcp).not.toHaveBeenCalled();
});
it('retries a failed settings read instead of displaying an unconfigured form', async () => {
  vi.mocked(applicationsApi.mcpConfiguration).mockRejectedValueOnce(new Error('offline'));
  mount();
  await screen.findByText('服务配置暂不可用');
  expect(screen.queryByRole('button', { name: '保存并连接' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('textbox', { name: '服务器地址' });
});
it('uses the exact connection and installation revisions when revoking or disconnecting', async () => {
  current = structuredClone(saved);
  vi.mocked(applicationsApi.connections).mockResolvedValue([
    {
      id: id(30),
      installationId: installation.id,
      key: 'notes',
      adapter: 'mcp',
      authority: { service: 'keeco.mcp', reference: saved.id, revision: String(saved.revision) },
      configuration: {},
      state: 'connected',
      revision: 4,
      createdAt: installation.createdAt,
      updatedAt: installation.updatedAt
    }
  ]);
  vi.mocked(applicationsApi.unbindConnection).mockResolvedValue(installation);
  vi.mocked(applicationsApi.revokeMcp).mockResolvedValue({
    ...saved,
    status: 'revoked',
    revision: 2
  });
  mount();
  await screen.findByText('已连接');
  fireEvent.click(screen.getByRole('button', { name: '断开关联' }));
  await waitFor(() =>
    expect(applicationsApi.unbindConnection).toHaveBeenCalledWith(
      installation.id,
      'notes',
      installation.controlRevision
    )
  );
  await waitFor(() =>
    expect((screen.getByRole('button', { name: '撤销授权' }) as HTMLButtonElement).disabled).toBe(
      false
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '撤销授权' }));
  await screen.findByText('撤销此连接授权？');
  expect(applicationsApi.revokeMcp).not.toHaveBeenCalled();
  // Shared confirmation uses its standard confirm action.
  fireEvent.click(screen.getByRole('button', { name: '确认' }));
  await waitFor(() =>
    expect(applicationsApi.revokeMcp).toHaveBeenCalledWith(
      installation.id,
      'remote',
      saved.revision
    )
  );
});

it('offers only host-configured programs and sends their identity without accepting commands', async () => {
  const program = { executableId: 'knowledge-service', isolationProfile: 'operator-approved' };
  vi.mocked(applicationsApi.mcpOptions).mockResolvedValue({ programs: [program] });
  mount();
  await screen.findByRole('combobox', { name: '连接方式' });
  await select('连接方式', '本机程序');
  await screen.findByRole('combobox', { name: '本机程序' });
  await select('本机程序', 'knowledge-service');
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(applicationsApi.configureMcp).toHaveBeenCalledTimes(1));
  expect(vi.mocked(applicationsApi.configureMcp).mock.calls[0]![2]).toMatchObject({
    transport: { kind: 'stdio', ...program },
    credentials: {},
    tools: ['search']
  });
  expect(applicationsApi.inspectMcp).not.toHaveBeenCalled();
});
it('retains editable input on a save conflict and refreshes authoritative settings', async () => {
  vi.mocked(applicationsApi.configureMcp).mockRejectedValueOnce(
    new ApiError(409, 'conflict', { error: { code: 'app_conflict' } })
  );
  mount();
  await inspect();
  await select('认证方式', '无需认证');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await screen.findByText('应用状态已变化，请刷新后重试。');
  expect((screen.getByRole('textbox', { name: '服务器地址' }) as HTMLInputElement).value).toBe(
    endpoint
  );
  expect(applicationsApi.bindConnection).not.toHaveBeenCalled();
  expect(vi.mocked(applicationsApi.mcpConfiguration).mock.calls.length).toBeGreaterThan(1);
});
it('preserves a conflict diagnostic when refresh finds configuration saved by another view', async () => {
  vi.mocked(applicationsApi.configureMcp).mockImplementationOnce(async () => {
    current = structuredClone(saved);
    throw new ApiError(409, 'conflict', { error: { code: 'app_conflict' } });
  });
  mount();
  await inspect();
  await select('认证方式', '无需认证');
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await screen.findByRole('button', { name: '修改连接' });
  expect(screen.getByText('应用状态已变化，请刷新后重试。')).toBeTruthy();
  expect(applicationsApi.bindConnection).not.toHaveBeenCalled();
});

it('shows host preparation failures and retries the current revision from connection settings', async () => {
  current = structuredClone(saved);
  vi.mocked(applicationsApi.connections).mockResolvedValue([
    {
      id: id(30),
      installationId: installation.id,
      key: 'notes',
      adapter: 'mcp',
      authority: { service: 'keeco.mcp', reference: saved.id, revision: String(saved.revision) },
      configuration: {},
      state: 'connected',
      revision: 4,
      createdAt: installation.createdAt,
      updatedAt: installation.updatedAt
    }
  ]);
  vi.mocked(applicationsApi.retry).mockResolvedValue(installation);
  mount({
    ...installation,
    effective: null,
    observedState: 'failed',
    failure: { code: 'preparation-failed', message: '服务暂不可用，请检查配置后重试。' }
  });
  await screen.findByText('服务暂不可用，请检查配置后重试。');
  expect(screen.queryByText('已连接')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试连接' }));
  await waitFor(() =>
    expect(applicationsApi.retry).toHaveBeenCalledWith(
      installation.id,
      installation.controlRevision
    )
  );
  expect(applicationsApi.configureMcp).not.toHaveBeenCalled();
});

it('connects a native agent only after the user acts and never sends credentials or grants', async () => {
  const version = structuredClone(fixture.version);
  version.definition.components = [
    { key: 'agent', driver: 'agent-adapter', adapter: 'codex', connection: 'codex' }
  ];
  version.definition.requirements.connections = [
    { key: 'codex', adapter: 'codex', required: true, configurationSchema: { type: 'object' } }
  ];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <ApplicationConnections
        installation={installation}
        version={version}
        scope={['native-agent']}
      />
    </QueryClientProvider>
  );
  const button = await screen.findByRole('button', { name: '连接智能体' });
  expect(applicationsApi.bindConnection).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() =>
    expect(applicationsApi.bindConnection).toHaveBeenCalledWith(installation.id, {
      expectedRevision: installation.controlRevision,
      key: 'codex',
      authority: { service: 'keeco.external-agents', reference: 'codex' },
      configuration: {}
    })
  );
  expect(applicationsApi.configureMcp).not.toHaveBeenCalled();
});
