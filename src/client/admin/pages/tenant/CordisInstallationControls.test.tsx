import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { InstalledPluginPackage } from '@tlaic/shared/api';
import { CordisInstallationControls, CordisPackageImport } from './CordisInstallationControls';

const command = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const configurationGet = vi.hoisted(() => vi.fn());
vi.mock('@tlaic/shared/pluginMarket', () => ({ PluginConfigurationForm: () => null }));
vi.mock('@tlaic/shared/api', async (original) => ({
  ...(await original<typeof import('@tlaic/shared/api')>()),
  pluginConfigurationsApi: { get: configurationGet }
}));
vi.mock('@tlaic/shared/api/client', async (original) => ({
  ...(await original<typeof import('@tlaic/shared/api/client')>()),
  apiGet: get,
  apiCommand: command
}));
afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  await new Promise((resolve) => setTimeout(resolve, 20));
});
function show(node: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <App>{node}</App>
    </QueryClientProvider>
  );
}
describe('Cordis installation controls', () => {
  it('enables through the runtime coordinator with the actual installation and CAS version', async () => {
    command.mockResolvedValue({ data: { kind: 'pending' } });
    const plugin = {
      installationHandle: 'installation-1',
      pluginKey: 'math',
      name: 'Math',
      native: { controlVersion: 7, desiredState: 'disabled' }
    } as InstalledPluginPackage;
    show(<CordisInstallationControls plugin={plugin} tenantId="tenant" />);
    fireEvent.click(screen.getByRole('button', { name: /^启\s*用$/ }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(
        '/api/v1/plugin-installations/installation-1/runtime/enable',
        { expectedControlVersion: 7 },
        expect.objectContaining({ headers: { 'Idempotency-Key': expect.any(String) } })
      )
    );
    expect(await screen.findByText('操作已保存，尚未生效。')).toBeTruthy();
    expect(screen.queryByText('插件已启用。')).toBeNull();
  });
  it('rolls back using the historical version id and latest configuration control version', async () => {
    command.mockResolvedValue({ data: { kind: 'applied' } });
    configurationGet.mockResolvedValue({ configuration: { controlVersion: 9 } });
    get.mockResolvedValue({ available: [], history: [{ id: 'history-v1', version: '1.0.0' }] });
    const plugin = {
      installationHandle: 'installation-1',
      pluginKey: 'math',
      name: 'Math',
      native: { controlVersion: 7, desiredState: 'enabled' }
    } as InstalledPluginPackage;
    show(<CordisInstallationControls plugin={plugin} tenantId="tenant" />);
    fireEvent.click(screen.getByRole('button', { name: /^配\s*置$/ }));
    await waitFor(() =>
      expect(get).toHaveBeenCalledWith('/api/v1/plugin-market/native/versions', {
        query: { installationHandle: 'installation-1' }
      })
    );
    fireEvent.mouseDown(screen.getByLabelText('插件版本'));
    fireEvent.click(await screen.findByText('回滚到 1.0.0'));
    fireEvent.click(screen.getByRole('button', { name: '切换版本' }));
    fireEvent.click(await screen.findByRole('button', { name: /^(OK|确\s*定)$/ }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(
        '/api/v1/plugin-market/native/version',
        {
          installationHandle: 'installation-1',
          expectedControlVersion: 9,
          action: 'rollback',
          rollbackVersionId: 'history-v1'
        },
        expect.objectContaining({ headers: { 'Idempotency-Key': expect.any(String) } })
      )
    );
  });
  it('imports source bytes without executing and requires an explicit trust selection', async () => {
    command
      .mockResolvedValueOnce({ data: { id: 'package-1' } })
      .mockResolvedValueOnce({ data: { contentDigest: 'digest' } });
    const imported = vi.fn();
    show(<CordisPackageImport onImported={imported} />);
    fireEvent.click(screen.getByRole('button', { name: '导入 Cordis 插件包' }));
    const pkg = {
      sourceNamespace: 'acme',
      packageKey: '@acme/math',
      manifest: { entries: [{ id: 'math', name: '@acme/math' }] },
      trust: 'trusted'
    };
    const files = [{ path: 'index.js', contentBase64: 'YQ==' }];
    fireEvent.change(screen.getByLabelText('Cordis 插件包 JSON'), {
      target: { value: JSON.stringify({ package: pkg, files }) }
    });
    fireEvent.click(screen.getByRole('button', { name: /^导\s*入$/ }));
    await waitFor(() => expect(imported).toHaveBeenCalledOnce());
    expect(command.mock.calls[0]).toEqual([
      '/api/v1/plugin-packages',
      { ...pkg, trust: 'untrusted' }
    ]);
    expect(command.mock.calls[1]).toEqual(['/api/v1/plugin-packages/package-1/content', { files }]);
  });
});
