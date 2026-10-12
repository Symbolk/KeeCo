import { App } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pluginMarketApi, type InstalledPluginPackage } from '@keeco/shared/api';
import { PluginLifecycleSurface } from './PluginLifecycleSurface';

const plugin: InstalledPluginPackage = {
  installationHandle: 'installation-test',
  operationHandle: 'operation-test',
  scope: { kind: 'tenant', tenantHandle: 'tenant-test' },
  installationState: 'installed_disabled',
  pluginKey: 'community.retrieval',
  pluginVersion: '1.0.0',
  name: 'retrieval',
  displayName: '资料检索插件',
  description: '为会话提供资料检索服务。',
  developer: { name: 'Community' },
  pluginCount: 1,
  manifest: {},
  manifestDigest: `sha256:${'a'.repeat(64)}`,
  evidence: { releaseHandle: 'release-test' },
  activation: { status: 'inactive', plugins: [] },
  createdBy: 'actor-test',
  createdAt: '2026-10-12T00:00:00Z'
};

beforeEach(() => {
  vi.spyOn(pluginMarketApi, 'listPackages').mockResolvedValue({ data: [plugin] });
  vi.spyOn(pluginMarketApi, 'listInstallablePlugins').mockResolvedValue({ data: [] });
  vi.spyOn(pluginMarketApi, 'listRemoteDeployments').mockResolvedValue({ items: [] });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App>
        <PluginLifecycleSurface tenantId="tenant-test" />
      </App>
    </QueryClientProvider>
  );
}

it('opens the shared product detail from an installed row and keeps management out of the list', async () => {
  mount();
  const row = await screen.findByRole('button', { name: '资料检索插件 企业' });
  expect(screen.queryByRole('button', { name: '启用' })).toBeNull();
  expect(screen.queryByRole('region', { name: '添加插件' })).toBeNull();
  fireEvent.keyDown(row, { key: 'Enter' });
  expect(await screen.findByRole('heading', { name: '资料检索插件' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '介绍' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '能力与权限' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '启用' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '信息' }));
  expect(screen.getByLabelText('资源信息').textContent).toContain('Community');
});

it('opens installation controls only through the add action', async () => {
  mount();
  await screen.findByRole('button', { name: '资料检索插件 企业' });
  fireEvent.click(screen.getByRole('button', { name: '添加插件' }));
  expect(await screen.findByRole('region', { name: '添加插件' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '安装到当前租户' })).toBeTruthy();
});
