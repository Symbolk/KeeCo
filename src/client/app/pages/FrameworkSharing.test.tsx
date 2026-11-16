import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiGet, apiCommand } from '@keeco/shared/api/client';
import { FrameworkSkills } from './FrameworkSkills';
import { PluginMcpSharing } from './PluginMcpSharing';

vi.mock('@keeco/shared/api/client', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function mount(child: React.ReactNode) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {child}
    </QueryClientProvider>
  );
}
const target = [{ key: 'codex', label: 'Codex', projects: true }];
it('scans the selected project and imports the selected skill once', async () => {
  vi.mocked(apiGet).mockResolvedValue(target);
  let installed = false;
  vi.mocked(apiCommand).mockImplementation(async (path) => {
    if (path.endsWith('/previous-links')) return [];
    if (path.endsWith('/project')) return { id: 'project-id', path: '/example/project' };
    if (path.endsWith('/scan'))
      return [
        {
          key: 'one',
          name: 'example-skill',
          description: 'Read notes',
          scope: 'repo',
          path: '/example/project/skill/SKILL.md',
          enabled: true,
          state: installed ? 'installed' : 'available'
        }
      ];
    if (path.endsWith('/import')) {
      installed = true;
      return {};
    }
    throw new Error('unexpected request');
  });
  mount(<FrameworkSkills owner="local-owner:test" />);
  fireEvent.click(await screen.findByRole('button', { name: '选择项目目录' }));
  await screen.findByText('/example/project');
  fireEvent.click(screen.getByRole('button', { name: '扫描 Codex' }));
  await screen.findByText('Read notes');
  fireEvent.click(screen.getByRole('button', { name: '安装到 KeeCo' }));
  expect(await screen.findByText('已安装')).toBeTruthy();
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/standard-plugins/frameworks/import', {
    key: 'one',
    framework: 'codex',
    projectId: 'project-id'
  });
});
it('shows the observed source and offers removal after link verification', async () => {
  const detail = {
    packageId: 'example-package',
    components: [{ id: 'skill:example', kind: 'agent-skill', name: 'example' }]
  };
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.endsWith('/frameworks')
      ? target
      : {
          origin: {
            framework: 'codex',
            scope: 'user',
            path: '/source/SKILL.md',
            plugin: 'example-plugin'
          }
        }
  );
  let state = 'available';
  vi.mocked(apiCommand).mockImplementation(async (_path, body) => {
    const { action } = body as { action: string };
    if (action === 'install') state = 'installed';
    if (action === 'remove') state = 'available';
    return { state };
  });
  mount(<FrameworkSkills owner="local-owner:test" detail={detail} />);
  await screen.findByText('/source/SKILL.md');
  fireEvent.click(await screen.findByRole('button', { name: '安装到 Codex' }));
  fireEvent.click(await screen.findByRole('button', { name: '移除链接' }));
  expect(await screen.findByRole('button', { name: '安装到 Codex' })).toBeTruthy();
});
it('requires tool selection, shows the token once and removes the revoked client', async () => {
  let active = false;
  const url = 'http://127.0.0.1:8000/mcp/plugins/grant';
  vi.mocked(apiGet).mockImplementation(async () => ({
    tools: [{ name: 'todos_read', title: '读取待办' }],
    clients: active
      ? [{ id: 'grant', client: 'Codex', active: true, tools: ['todos_read'], url }]
      : [],
    listenerError: ''
  }));
  vi.mocked(apiCommand).mockImplementation(async (path) => {
    if (path.endsWith('/revoke')) {
      active = false;
      return { revoked: true };
    }
    active = true;
    return { id: 'grant', url, token: 'test-only' };
  });
  mount(<PluginMcpSharing installationId="install" packageKey="@keeco/bundle-todos" />);
  const create = await screen.findByRole('button', { name: '授权本机客户端' });
  expect((create as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: '读取待办' }));
  fireEvent.click(create);
  expect(await screen.findByText(/export KEECO_MCP_grant=test-only/)).toBeTruthy();
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/plugin-mcp/installations/install', {
    client: 'Codex',
    key: '@keeco/bundle-todos',
    tools: ['todos_read']
  });
  fireEvent.click(screen.getByRole('button', { name: '隐藏令牌' }));
  expect(screen.queryByText(/test-only/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '断开连接' }));
  const confirmation = await screen.findByRole('dialog');
  expect(active).toBe(true);
  fireEvent.click(within(confirmation).getByRole('button', { name: '断开连接' }));
  await waitFor(() => expect(active).toBe(false));
});
