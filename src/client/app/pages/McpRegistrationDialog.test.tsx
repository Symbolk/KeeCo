import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '../../shared/api/client';
import { selectOption } from '../../shared/test/selectOption';
import { McpRegistrationDialog } from './McpRegistrationDialog';
vi.mock('../../shared/api/client', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
vi.mock('./StandardPluginManagement', () => ({
  StandardPluginManagement: () => <div>授权管理</div>
}));
beforeEach(() => {
  vi.mocked(apiGet).mockReset().mockResolvedValue({ stdioPrograms: [] });
  vi.mocked(apiCommand).mockReset();
});
function show(options: { integration?: 'linkeemem' } = {}) {
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <McpRegistrationDialog {...options} open onClose={onClose} onConnected={vi.fn()} />
    </QueryClientProvider>
  );
  return onClose;
}
it('preserves MCP drafts after failed saves; retries the same receipt', async () => {
  vi.mocked(apiCommand)
    .mockRejectedValueOnce(new Error('暂时失败'))
    .mockResolvedValueOnce({
      plugin: {
        installationId: 'installation',
        packageId: 'package',
        packageKey: 'custom-mcp',
        name: '我的服务',
        status: 'installed_disabled'
      }
    });
  const close = show();
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '我的服务' } });
  fireEvent.change(screen.getByLabelText('服务地址'), {
    target: { value: 'https://example.com/mcp' }
  });
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('我的服务');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存并配置授权' }).hasAttribute('disabled')).toBe(
      false
    )
  );
  fireEvent.click(screen.getByRole('button', { name: '保存并配置授权' }));
  await screen.findByText('暂时失败');
  expect(close).not.toHaveBeenCalled();
  expect((screen.getByLabelText('服务地址') as HTMLInputElement).value).toBe(
    'https://example.com/mcp'
  );
  fireEvent.click(screen.getByRole('button', { name: '保存并配置授权' }));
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
  vi.mocked(apiGet).mockResolvedValue({ connectors: [], stdioPrograms: ['reports'] });
  vi.mocked(apiCommand).mockResolvedValue({
    plugin: {
      installationId: 'install',
      packageId: 'package',
      packageKey: 'package-key',
      name: '本地报表',
      status: 'installed_disabled'
    }
  });
  const close = show();
  fireEvent.click(screen.getByRole('radio', { name: '本机程序（stdio）' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '本地报表' } });
  await selectOption(await screen.findByRole('combobox', { name: '已注册的程序' }), 'reports');
  const args = screen.getByLabelText('程序参数（JSON 数组）');
  fireEvent.change(args, { target: { value: '--scope read only' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并配置授权' }));
  await screen.findByText('请将参数填写为 JSON 字符串数组。');
  expect(apiCommand).not.toHaveBeenCalled();
  fireEvent.change(args, { target: { value: '["--scope","read only",""]' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并配置授权' }));
  await screen.findByText('授权管理');
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/standard-plugins/mcp-registrations', {
    transport: 'stdio',
    command: 'reports',
    args: ['--scope', 'read only', ''],
    name: '本地报表',
    idempotencyKey: expect.any(String)
  });
  expect(close).not.toHaveBeenCalled();
});

it('explains why a host without registered stdio programs cannot create a local connection', async () => {
  show();
  fireEvent.click(screen.getByRole('radio', { name: '本机程序（stdio）' }));
  expect(await screen.findByText('此宿主尚无可用的已注册程序。')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '本地报表' } });
  expect(screen.getByRole('button', { name: '保存并配置授权' }).hasAttribute('disabled')).toBe(
    true
  );
});

it.each(['library', 'registry'])(
  'registers the Skill and MCP from the %s without sending credentials or enabling the connection',
  async (entry) => {
    const onClose = show(entry === 'library' ? { integration: 'linkeemem' } : {});
    if (entry === 'registry')
      await selectOption(screen.getByRole('combobox', { name: '插件' }), 'LinKeeMem');
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('LinKeeMem');
    expect(screen.queryByLabelText('传输方式')).toBeNull();
    const endpoint = screen.getByLabelText('服务地址');
    fireEvent.change(endpoint, { target: { value: 'https://example.com/mcp?token=private' } });
    const submit = screen.getByRole('button', { name: '保存并配置授权' });
    await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
    fireEvent.click(submit);
    await screen.findByText('服务地址不能包含查询参数，请在授权时填写令牌。');
    expect(apiCommand).not.toHaveBeenCalled();
    vi.mocked(apiCommand).mockResolvedValue({
      plugin: {
        name: 'LinKeeMem',
        installationId: 'i',
        packageId: 'p',
        packageKey: 'library',
        status: 'installed_disabled'
      }
    });
    fireEvent.change(endpoint, { target: { value: 'https://example.com/mcp' } });
    fireEvent.click(submit);
    await screen.findByText('授权管理');
    expect(apiCommand).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/standard-plugins/mcp-registrations',
      {
        name: 'LinKeeMem',
        integration: 'linkeemem',
        includeSkill: true,
        transport: 'streamable-http',
        url: 'https://example.com/mcp',
        idempotencyKey: expect.any(String)
      }
    );
    expect(onClose).not.toHaveBeenCalled();
  }
);
