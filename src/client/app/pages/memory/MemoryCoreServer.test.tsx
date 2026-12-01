import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { memoryCatalogDetail } from '@keeco/plugins/memory/client/catalogDetail';
import { scopedMemoryApi } from '@keeco/plugins/memory/client/api/scopedMemory';
import { apiGet, apiCommand } from '@keeco/shared/api/client';

import McpManagementContent from '../McpManagementContent';
import { McpManagementContentContext } from '@keeco/shared/pluginUI/catalogManagement';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { kind: 'local-owner', ownerId: 'owner' }, status: 'authenticated' })
}));
vi.mock('@keeco/shared/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api/client')>()),
  apiGet: vi.fn(),
  apiCommand: vi.fn()
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function Destination() {
  const location = useLocation();
  return <output aria-label="当前位置">{location.pathname + location.search}</output>;
}
function mount() {
  vi.spyOn(scopedMemoryApi, 'scopes').mockResolvedValue([
    { kind: 'personal', id: 'owner', label: '个人记忆', writable: true }
  ]);
  const detail = memoryCatalogDetail({
    pkg: { packageKey: 'linkeemem', builtin: 'memory', digest: 'current' },
    serverIds: [],
    matchingIds: ['owned'],
    installed: true,
    enabledId: undefined,
    active: true,
    localOwner: true,
    management: false,
    manageAccounts: false,
    busy: false,
    onInstall: vi.fn(),
    onManage: vi.fn(),
    hostAccountConnection: null
  });
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={['/market/plugins?plugin=linkeemem']}>
        <Destination />
        <McpManagementContentContext.Provider value={McpManagementContent}>
          <Routes>
            <Route path="/market/plugins" element={detail?.body} />
          </Routes>
        </McpManagementContentContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
it.each([true, false])(
  'shows slow stop progress until the host settles (success=%s)',
  async (success) => {
    let running = true;
    vi.mocked(apiGet).mockImplementation(
      async (path) =>
        (path.endsWith('/server')
          ? { state: running ? 'running' : 'stopped' }
          : { connections: [] }) as never
    );
    let finish = () => {};
    const stop = new Promise<void>((resolve) => {
      finish = resolve;
    });
    vi.mocked(apiCommand).mockImplementation(async () => {
      await stop;
      if (!success) throw new Error('unavailable');
      running = false;
      return { state: 'stopped' } as never;
    });
    mount();
    const stopButton = await screen.findByRole('button', { name: '停止服务端' });
    fireEvent.click(stopButton);
    await waitFor(() => expect(stopButton.hasAttribute('disabled')).toBe(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    await screen.findByRole('dialog', { name: '正在停止记忆服务…' }, { timeout: 4000 });
    expect(apiCommand).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/standard-plugins/builtins/memory/server/stop',
      {}
    );
    finish();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const action = await screen.findByRole('button', {
      name: success ? '启动服务端' : '停止服务端'
    });
    expect(action.hasAttribute('disabled')).toBe(false);
    if (!success) expect((await screen.findByRole('alert')).textContent).toContain('停止服务失败');
  }
);

it.each(['discovery', 'manual'])(
  'configures an external server in place via %s',
  async (action) => {
    const endpoint =
      action === 'discovery' ? 'http://127.0.0.1:8765/mcp' : 'https://example.com/mcp';
    const packageKey = 'custom-mcp-' + 'a'.repeat(40);
    const installationId = 'owned';
    const componentId = 'mcp:linkeemem';
    const plugin = { installationId, packageId: 'package', packageKey, name: 'LinkeeMem' };
    const config = { mcpServers: { LinkeeMem: { type: 'streamableHttp', url: endpoint } } };
    const addresses = [action === 'discovery' ? '127.0.0.1' : '203.0.113.1'];
    let approved = false;
    let active = false;
    vi.mocked(apiGet).mockImplementation(async (path) => {
      if (path.endsWith('/server')) return { state: 'stopped' } as never;
      if (path.endsWith('/peers')) return { peers: [{ endpoint }] } as never;
      if (path.endsWith('/installations'))
        return [
          {
            installation: {
              id: installationId,
              controlVersion: 1,
              observedState: active ? 'active' : 'installed_disabled'
            },
            revision: {
              packageId: plugin.packageId,
              packageKey,
              digest: 'digest',
              originalVersion: '1.0',
              components: [
                {
                  id: componentId,
                  name: 'LinkeeMem',
                  kind: 'mcp-server',
                  descriptor: { config: { url: endpoint } }
                }
              ]
            },
            control: { phase: 'idle', acquisitions: [] }
          }
        ] as never;
      if (path.endsWith('/approvals'))
        return {
          data: approved
            ? [
                {
                  installationId,
                  componentId,
                  packageDigest: 'digest',
                  revision: 1,
                  status: 'approved',
                  tools: [],
                  addresses
                }
              ]
            : []
        } as never;
      return {
        connections: active
          ? [
              {
                ...plugin,
                status: 'active',
                availableToolCount: 2,
                canBrowse: true,
                serverOrigin: new URL(endpoint).origin
              }
            ]
          : []
      } as never;
    });
    vi.mocked(apiCommand).mockImplementation(async (path) => {
      if (path.endsWith('/mcp-registrations')) return { plugins: [plugin] } as never;
      if (path.endsWith('/endpoint-addresses'))
        return { data: { addresses, privateNetwork: action === 'discovery' } } as never;
      if (path.endsWith('/approvals')) approved = true;
      if (path.endsWith('/enable')) active = true;
      return {} as never;
    });
    mount();
    await screen.findByText('记忆服务尚未启动');
    fireEvent.click(screen.getByRole('button', { name: /连接其他服务端/ }));
    const picker = within(await screen.findByRole('dialog', { name: '连接其他服务端' }));
    const input = picker.getByRole<HTMLTextAreaElement>('textbox', { name: 'MCP 配置（JSON）' });
    const save = picker.getByRole<HTMLButtonElement>('button', { name: '保存并配置授权' });
    const detect = picker.getByRole('button', { name: '检测本机服务' });
    expect(save.form).toBe(input.form);
    expect(detect.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    if (action === 'discovery') {
      fireEvent.click(detect);
      fireEvent.click(await picker.findByRole('button', { name: new RegExp('选用') }));
      expect(JSON.parse(input.value)).toEqual(config);
    } else {
      fireEvent.change(input, { target: { value: endpoint } });
      fireEvent.click(save);
      await picker.findByRole('alert');
      fireEvent.change(input, {
        target: {
          value: JSON.stringify({
            mcpServers: {
              LinkeeMem: {
                ...config.mcpServers.LinkeeMem,
                headers: { Authorization: 'Bearer fixture-only' }
              }
            }
          })
        }
      });
    }
    expect(apiCommand).not.toHaveBeenCalled();
    fireEvent.click(save);
    const editor = within(await screen.findByRole('dialog', { name: '连接设置' }));
    const editorConfig = await editor.findByLabelText<HTMLTextAreaElement>('MCP 配置（JSON）');
    expect(apiCommand).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/standard-plugins/mcp-registrations',
      {
        ...config,
        integration: 'linkeemem',
        idempotencyKey: expect.any(String)
      }
    );
    expect(editor.queryByLabelText(/允许的 IP 地址/)).toBeNull();
    const headers = { Authorization: 'Bearer fixture-only' };
    if (action === 'discovery') {
      fireEvent.change(editorConfig, {
        target: {
          value: JSON.stringify({
            mcpServers: { LinkeeMem: { ...config.mcpServers.LinkeeMem, headers } }
          })
        }
      });
      fireEvent.click(editor.getByRole('button', { name: '保存连接配置' }));
      fireEvent.click(await editor.findByRole('checkbox', { name: '允许访问私有网络' }));
    } else {
      expect(JSON.parse(editorConfig.value).mcpServers.LinkeeMem.headers).toEqual(headers);
    }
    fireEvent.click(editor.getByRole('button', { name: '保存连接配置' }));
    await editor.findByRole('heading', { name: '授权已保存' });
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({
        url: endpoint,
        headers,
        addresses,
        allowPrivateNetwork: action === 'discovery'
      })
    );
    expect(editor.queryByText(/服务已连接/)).toBeNull();
    fireEvent.click(editor.getByRole('button', { name: '启用服务' }));
    expect(await editor.findByText('服务已连接，可用工具 2 个。')).toBeTruthy();
    const library = await screen.findByText('外部记忆库');
    expect(within(library.closest('a')!).getByText('已连接 · LinkeeMem')).toBeTruthy();
    expect(screen.getByLabelText('当前位置').textContent).toBe('/market/plugins?plugin=linkeemem');
    fireEvent.click(editor.getByRole('button', { name: '返回服务列表' }));
    const list = within(await screen.findByRole('dialog', { name: '连接其他服务端' }));
    const services = within(await list.findByRole('region', { name: '已配置的服务' }));
    const connected = services.getByRole('button', { name: 'LinkeeMem', description: '已连接' });
    expect(within(connected).getByText(new URL(endpoint).host)).toBeTruthy();
    fireEvent.click(connected);
    await screen.findByRole('dialog', { name: '连接设置' });
    expect(screen.getByLabelText('当前位置').textContent).toBe('/market/plugins?plugin=linkeemem');
  }
);

it('opens sharing in place and exposes one library entry with its scopes', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path.endsWith('/server')) return { state: 'running' } as never;
    if (path.includes('/plugin-mcp/installations/'))
      return {
        clients: [],
        tools: [{ name: 'memory_recall', title: '读取记忆' }],
        scopes: [{ kind: 'personal', id: 'owner', label: '个人记忆', writable: true }]
      } as never;
    return { connections: [] } as never;
  });
  mount();
  const library = await screen.findByRole('link', { name: '打开记忆' });
  await within(library).findByText('个人记忆');
  expect(screen.getAllByRole('link')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /管理共享/ }));
  const sharing = within(await screen.findByRole('dialog', { name: '管理共享' }));
  fireEvent.click(await sharing.findByRole('checkbox', { name: '个人记忆 读取' }));
  expect((sharing.getByRole('button', { name: '仅授权' }) as HTMLButtonElement).disabled).toBe(
    false
  );
  expect(apiCommand).not.toHaveBeenCalled();
  expect(screen.getByLabelText('当前位置').textContent).toBe('/market/plugins?plugin=linkeemem');
});
