import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '../../shared/api/client';
import { selectOption } from '../../shared/test/selectOption';
import { CustomConnectors } from './CustomConnectors';
vi.mock('../../shared/api/client', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
vi.mock('./StandardPluginManagement', () => ({
  StandardPluginManagement: () => <div>授权管理</div>
}));
beforeEach(() => {
  vi.mocked(apiGet).mockReset().mockResolvedValue({ connectors: [] });
  vi.mocked(apiCommand).mockReset();
});
function show() {
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CustomConnectors open onClose={onClose} onConnected={vi.fn()} />
    </QueryClientProvider>
  );
  return onClose;
}
it('preserves MCP drafts across protocol switches and failed saves; retries the same receipt', async () => {
  vi.mocked(apiCommand)
    .mockRejectedValueOnce(new Error('暂时失败'))
    .mockResolvedValueOnce({
      connector: {
        installationId: 'installation',
        packageId: 'package',
        packageKey: 'custom-mcp',
        name: '我的服务',
        status: 'installed_disabled'
      }
    });
  const close = show();
  await selectOption(screen.getByRole('combobox', { name: '协议' }), 'MCP');
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '我的服务' } });
  fireEvent.change(screen.getByLabelText('服务地址'), {
    target: { value: 'https://example.com/mcp' }
  });
  await selectOption(screen.getByRole('combobox', { name: '协议' }), 'HTTP');
  await selectOption(screen.getByRole('combobox', { name: '协议' }), 'MCP');
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('我的服务');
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
  expect(close).toHaveBeenCalledTimes(1);
});
it('shows an MCP load error and retries without treating it as an empty catalog', async () => {
  vi.mocked(apiGet)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValue({ connectors: [] });
  show();
  await selectOption(screen.getByRole('combobox', { name: '协议' }), 'MCP');
  await screen.findByText('MCP 连接管理暂时无法加载。');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(screen.queryByText('MCP 连接管理暂时无法加载。')).toBeNull());
  expect(apiCommand).not.toHaveBeenCalled();
});
