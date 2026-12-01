import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import type { McpRegistrationCredentialDraft } from '@keeco/contracts';
import { apiCommand, apiGet } from '../../shared/api/client';
import { selectOption } from '../../shared/test/selectOption';
import { McpRegistrationDialog } from './McpRegistrationDialog';
vi.mock('../../shared/api/client', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
vi.mock('./StandardPluginManagement', () => ({
  StandardPluginManagement: ({
    mcpCredentialDraft
  }: {
    mcpCredentialDraft?: McpRegistrationCredentialDraft;
  }) => (
    <div>
      授权管理
      {mcpCredentialDraft && (
        <output aria-label="当前授权草稿">{JSON.stringify(mcpCredentialDraft)}</output>
      )}
    </div>
  )
}));
beforeEach(() => {
  vi.mocked(apiGet).mockReset().mockResolvedValue({ stdioPrograms: [] });
  vi.mocked(apiCommand).mockReset();
});
function show() {
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <McpRegistrationDialog open onClose={onClose} onConnected={vi.fn()} />
    </QueryClientProvider>
  );
  return onClose;
}
function paste(value: unknown) {
  fireEvent.change(screen.getByLabelText('MCP 配置（JSON）'), {
    target: { value: JSON.stringify(value) }
  });
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: '保存并配置授权' }));
}

it('preserves MCP drafts after failed saves; retries the same receipt', async () => {
  vi.mocked(apiCommand)
    .mockRejectedValueOnce(new Error('暂时失败'))
    .mockResolvedValueOnce({
      plugins: [
        {
          installationId: 'installation',
          packageId: 'package',
          packageKey: 'custom-mcp',
          name: '我的服务',
          status: 'installed_disabled'
        }
      ]
    });
  const close = show();
  const document = { mcpServers: { 我的服务: { url: 'https://example.com/mcp' } } };
  paste(document);
  save();
  await screen.findByText('暂时失败');
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText<HTMLTextAreaElement>('MCP 配置（JSON）').value).toBe(
    JSON.stringify(document)
  );
  save();
  await screen.findByText('授权管理');
  expect(apiCommand).toHaveBeenCalledTimes(2);
  expect(vi.mocked(apiCommand).mock.calls[1]?.[1]).toEqual(
    vi.mocked(apiCommand).mock.calls[0]?.[1]
  );
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /close|关闭/i }));
  expect(close).toHaveBeenCalledTimes(1);
});
it('shows an MCP load error and retries without treating it as an empty catalog', async () => {
  vi.mocked(apiGet)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValue({ stdioPrograms: [] });
  show();
  await screen.findByText('MCP 连接管理暂时无法加载。');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(screen.queryByText('MCP 连接管理暂时无法加载。')).toBeNull());
  expect(apiCommand).not.toHaveBeenCalled();
});

it('offers the registered stdio programs and keeps argument boundaries through the approval handoff', async () => {
  vi.mocked(apiGet).mockResolvedValue({ stdioPrograms: ['reports'] });
  vi.mocked(apiCommand).mockResolvedValue({
    plugins: [
      {
        installationId: 'install',
        packageId: 'package',
        packageKey: 'package-key',
        name: '本地报表',
        status: 'installed_disabled'
      }
    ]
  });
  show();
  await screen.findByText('reports');
  paste({ mcpServers: { 本地报表: { command: 'reports', args: '--scope read only' } } });
  save();
  await screen.findByText('请输入包含 mcpServers 对象的有效 JSON。');
  expect(apiCommand).not.toHaveBeenCalled();
  const document = {
    mcpServers: { 本地报表: { command: 'reports', args: ['--scope', 'read only', ''] } }
  };
  const server = { ...document.mcpServers.本地报表, env: { API_KEY: 'fixture-only' } };
  paste({ mcpServers: { 本地报表: server } });
  save();
  await screen.findByText('授权管理');
  expect(JSON.parse(screen.getByLabelText('当前授权草稿').textContent!)).toEqual({
    packageId: 'package',
    name: '本地报表',
    server
  });
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/standard-plugins/mcp-registrations', {
    ...document,
    idempotencyKey: expect.any(String)
  });
});

it('only submits the JSON mcpServers format', async () => {
  show();
  paste({ name: 'linkeemem', url: 'https://memory.example/mcp', transport: 'streamable-http' });
  save();
  await screen.findByText('请输入包含 mcpServers 对象的有效 JSON。');
  expect(apiCommand).not.toHaveBeenCalled();
});

it('drafts credentials independently for both LinkeeMem connections', async () => {
  const servers = {
    linkeemem: { type: 'streamableHttp', url: 'https://memory.example/mcp' },
    'linkeemem-enterprise': { type: 'streamableHttp', url: 'https://memory.example/work/mcp' }
  };
  const names = Object.keys(servers) as (keyof typeof servers)[];
  vi.mocked(apiCommand).mockResolvedValue({
    plugins: names.map((name) => ({
      installationId: name + '-install',
      packageId: name + '-package',
      packageKey: name + '-key',
      name,
      status: 'installed_disabled'
    }))
  });
  show();
  paste({
    mcpServers: Object.fromEntries(
      names.map((name) => [
        name,
        { ...servers[name], headers: { Authorization: 'Bearer fixture-' + name } }
      ])
    )
  });
  save();
  const draft = await screen.findByLabelText('当前授权草稿');
  expect(JSON.parse(draft.textContent!)).toEqual({
    packageId: 'linkeemem-package',
    name: 'linkeemem',
    server: { ...servers.linkeemem, headers: { Authorization: 'Bearer fixture-linkeemem' } }
  });
  await selectOption(
    screen.getByRole('combobox', { name: '选择要授权的 MCP 连接' }),
    'linkeemem-enterprise'
  );
  expect(JSON.parse(screen.getByLabelText('当前授权草稿').textContent!)).toEqual({
    packageId: 'linkeemem-enterprise-package',
    name: 'linkeemem-enterprise',
    server: {
      ...servers['linkeemem-enterprise'],
      headers: { Authorization: 'Bearer fixture-linkeemem-enterprise' }
    }
  });
  expect(apiCommand).toHaveBeenCalledExactlyOnceWith('/api/v1/standard-plugins/mcp-registrations', {
    mcpServers: servers,
    idempotencyKey: expect.any(String)
  });
});
