import { App, ConfigProvider } from '@keeco/components/basic';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError } from '../../shared/api/errors';
import { selectOption } from '../../shared/test/selectOption';
import { catalogConnectionPresentation } from '../plugins/catalog/managementContributions';
import { StandardPluginManagement } from './StandardPluginManagement';

vi.mock('../../shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'account', tenantId: 'tenant' } })
}));
vi.mock('../../shared/api/client', () => ({ apiGet: vi.fn(), apiCommand: vi.fn() }));
const snapshot = {
  installation: {
    id: 'installation',
    packageId: 'package',
    controlVersion: 3,
    observedState: 'installed_disabled'
  },
  revision: {
    packageId: 'package',
    packageKey: 'calendar',
    digest: 'digest',
    originalVersion: '1.0',
    components: [
      {
        id: 'mcp:calendar',
        name: 'Calendar',
        kind: 'mcp-server',
        descriptor: { config: { type: 'streamable-http', url: 'https://calendar.example/mcp' } }
      }
    ]
  },
  control: { phase: 'idle' }
};
let approved = false;
let approvalFailure = false;
function show(memoryConnection = false) {
  return render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ConfigProvider theme={{ token: { motion: false } }}>
          <App>
            <StandardPluginManagement
              packageKey={memoryConnection ? 'linkeemem' : 'calendar'}
              connectionPresentation={
                memoryConnection
                  ? catalogConnectionPresentation('linkeemem', 'mcp:linkeemem')
                  : undefined
              }
            />
          </App>
        </ConfigProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
}
beforeEach(() => {
  approved = false;
  approvalFailure = false;
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path.includes('approvals')) {
      if (approvalFailure) throw new Error('denied');
      return {
        data: approved
          ? [
              {
                installationId: 'installation',
                componentId: 'mcp:calendar',
                packageDigest: 'digest',
                revision: 1,
                status: 'approved',
                addresses: ['203.0.113.1'],
                tools: ['read'],
                profile: '2025-06-18',
                credentialMethod: 'bearer'
              }
            ]
          : []
      } as never;
    }
    return [snapshot] as never;
  });
  vi.mocked(apiCommand).mockReset();
  vi.mocked(apiCommand).mockImplementation(async () => {
    approved = true;
    return {} as never;
  });
});
afterEach(cleanup);

it('clears historical activation errors from the disabled view after resources have been released', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.includes('approvals')
      ? ({ data: [] } as never)
      : ([
          {
            ...snapshot,
            control: {
              phase: 'idle',
              acquisitions: [
                { componentId: 'mcp:calendar', released: true, failure: 'host_unavailable' }
              ]
            }
          }
        ] as never)
  );
  show();
  await screen.findByRole('switch', { name: '启用插件' });
  expect(screen.queryByText(/当前宿主无法运行此插件/)).toBeNull();
});

it.each([
  ['http://127.0.0.1:8765/mcp', '127.0.0.1'],
  ['http://[::1]:8765/mcp', '::1']
])(
  'populates literal IP endpoint %s and avoids duplicating a pasted Bearer prefix',
  async (url, address) => {
    const current = structuredClone(snapshot);
    current.revision.components[0]!.descriptor.config.url = url;
    vi.mocked(apiGet).mockImplementation(async (path) =>
      path.includes('approvals') ? ({ data: [] } as never) : ([current] as never)
    );
    show();
    expect(
      ((await screen.findByLabelText('Calendar 允许的 IP 地址')) as HTMLInputElement).value
    ).toBe(address);
    const save = screen.getByRole('button', { name: '保存连接配置' });
    expect((save as HTMLButtonElement).disabled).toBe(false);
    await selectOption(screen.getByRole('combobox', { name: 'Calendar 凭据方式' }), 'Bearer Token');
    fireEvent.change(screen.getByLabelText('Calendar 连接凭据'), {
      target: { value: 'Bearer isolated-test-token' }
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(apiCommand).toHaveBeenCalledWith(
        '/api/v1/mcp/approvals',
        expect.objectContaining({
          addresses: [address],
          headers: { Authorization: 'Bearer isolated-test-token' },
          allowPrivateNetwork: false
        })
      )
    );
  }
);

it('explains why a hostname connection cannot be saved until its addresses are approved', async () => {
  show();
  const addresses = await screen.findByLabelText('Calendar 允许的 IP 地址');
  expect(
    screen.getByText('请先点击「解析地址」，或填写允许的 IP 地址，才能保存连接配置。')
  ).toBeTruthy();
  expect((screen.getByRole('button', { name: '保存连接配置' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(addresses.getAttribute('aria-describedby')).toBeTruthy();
});

it('defaults a new connection to automatic negotiation without claiming a negotiated version', async () => {
  show();
  const addresses = await screen.findByLabelText('Calendar 允许的 IP 地址');
  expect(screen.getByText('尚无成功连接记录')).toBeTruthy();
  expect(screen.queryByLabelText('Calendar MCP 协议版本')).toBeNull();
  fireEvent.change(addresses, { target: { value: '203.0.113.1' } });
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({ profile: 'auto' })
    )
  );
});

it('shows actual handshake facts for an old pinned connection without any version controls', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.includes('approvals')
      ? ({
          data: [
            {
              installationId: 'installation',
              componentId: 'mcp:calendar',
              packageDigest: 'digest',
              revision: 1,
              status: 'approved',
              addresses: ['203.0.113.1'],
              tools: [],
              profile: '2025-06-18',
              connectionInfo: {
                protocolVersion: '2025-06-18',
                server: { name: 'Calendar peer', version: '7.2.0' },
                connectedAt: '2026-11-19T07:00:00.000Z'
              }
            }
          ]
        } as never)
      : ([snapshot] as never)
  );
  show();
  await screen.findByText('Calendar peer');
  expect(screen.getByText('7.2.0')).toBeTruthy();
  expect(screen.queryByLabelText('Calendar MCP 协议版本')).toBeNull();
  expect(screen.queryByText('高级兼容设置')).toBeNull();
  expect(screen.queryByRole('button', { name: '恢复自动协商' })).toBeNull();
  expect(screen.queryByText('实际协议版本')).toBeNull();
  expect(apiCommand).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({ profile: 'auto', preserveCredentials: true })
    )
  );
});

it('saves automatic negotiation when an old approval has no profile field', async () => {
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.includes('approvals')
      ? ({
          data: [
            {
              installationId: 'installation',
              componentId: 'mcp:calendar',
              packageDigest: 'digest',
              revision: 1,
              status: 'approved',
              addresses: ['203.0.113.1'],
              tools: []
            }
          ]
        } as never)
      : ([snapshot] as never)
  );
  show();
  await screen.findByText('已配置连接');
  expect(screen.queryByLabelText('Calendar MCP 协议版本')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({ profile: 'auto', preserveCredentials: true })
    )
  );
});

it('enables a code plugin with one switch bound to the displayed revision', async () => {
  const current = {
    ...structuredClone(snapshot),
    codeApproved: false,
    revision: {
      ...snapshot.revision,
      components: [{ id: 'host', name: 'Calendar', kind: 'bundle-host', descriptor: {} }]
    }
  };
  vi.mocked(apiGet).mockResolvedValue([current] as never);
  vi.mocked(apiCommand).mockResolvedValue({} as never);
  show();
  fireEvent.click(await screen.findByRole('switch', { name: '启用插件' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledExactlyOnceWith(
      `/api/v1/standard-plugins/installations/${current.installation.id}/enable`,
      {
        expectedControlVersion: current.installation.controlVersion,
        approvedDigest: current.revision.digest
      }
    )
  );
});
it('saves a bearer credential, reloads its non-secret method, and preserves it on later edits', async () => {
  show();
  const addresses = await screen.findByLabelText('Calendar 允许的 IP 地址');
  fireEvent.change(addresses, { target: { value: '203.0.113.1' } });
  await selectOption(screen.getByRole('combobox', { name: 'Calendar 凭据方式' }), 'Bearer Token');
  fireEvent.change(screen.getByLabelText('Calendar 连接凭据'), {
    target: { value: 'isolated-secret' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({
        headers: { Authorization: 'Bearer isolated-secret' },
        profile: 'auto',
        expectedRevision: null
      })
    )
  );
  await screen.findByText('已配置连接');
  cleanup();
  show();
  await screen.findByText('已配置连接');
  expect(screen.queryByDisplayValue('isolated-secret')).toBeNull();
  expect(screen.getByRole('heading', { name: '连接设置' })).toBeTruthy();
  expect(screen.queryByLabelText('Calendar 允许的工具名')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenLastCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({
        headers: {},
        preserveCredentials: true,
        expectedRevision: 1,
        profile: 'auto'
      })
    )
  );
});

it('keeps installation controls accessible when approval reads fail', async () => {
  approvalFailure = true;
  show();
  await screen.findByText('无法读取连接配置');
  expect((screen.getByRole('switch', { name: '启用插件' }) as HTMLButtonElement).disabled).toBe(
    false
  );
  expect(screen.queryByText('连接尚未授权或已撤销')).toBeNull();
});

it('retains a failed authorization draft for retry', async () => {
  vi.mocked(apiCommand).mockRejectedValue(new Error('offline'));
  show();
  fireEvent.change(await screen.findByLabelText('Calendar 允许的 IP 地址'), {
    target: { value: '203.0.113.1' }
  });
  await selectOption(screen.getByRole('combobox', { name: 'Calendar 凭据方式' }), 'API Key');
  fireEvent.change(screen.getByLabelText('Calendar 连接凭据'), {
    target: { value: 'retry-secret' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await screen.findByRole('alert');
  expect(screen.getByDisplayValue('retry-secret')).toBeTruthy();
  expect(apiCommand).toHaveBeenCalledWith(
    '/api/v1/mcp/approvals',
    expect.objectContaining({ headers: { 'X-API-Key': 'retry-secret' } })
  );
});

it('reloads a failed transition before recovering and retains the failure across remounts', async () => {
  let current = structuredClone(snapshot) as typeof snapshot & {
    installation: { lastError?: string | null };
  };
  vi.mocked(apiGet).mockImplementation(async (path) =>
    path.includes('approvals') ? ({ data: [] } as never) : ([current] as never)
  );
  vi.mocked(apiCommand).mockImplementation(async (path) => {
    if (path.endsWith('/enable')) {
      current = {
        ...current,
        installation: {
          ...current.installation,
          controlVersion: 4,
          observedState: 'failed',
          lastError: 'connection_failed'
        },
        control: { phase: 'activation_failed' }
      };
      throw new ApiError(502, 'not safe to render', {
        error: { code: 'activation_failed', reason: 'connection_failed' }
      });
    }
    current = {
      ...current,
      installation: {
        ...current.installation,
        controlVersion: 5,
        observedState: 'installed_disabled',
        lastError: null
      },
      control: { phase: 'idle' }
    };
    return {} as never;
  });
  show();
  fireEvent.click(await screen.findByRole('switch', { name: '启用插件' }));
  await screen.findByText(
    '无法连接插件服务或启动插件程序。请检查服务和程序配置，恢复安装后再启用。'
  );
  await screen.findByRole('button', { name: '恢复安装' });
  expect(screen.queryByText('not safe to render')).toBeNull();
  cleanup();
  show();
  await screen.findByText(
    '无法连接插件服务或启动插件程序。请检查服务和程序配置，恢复安装后再启用。'
  );
  fireEvent.click(screen.getByRole('button', { name: '恢复安装' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenLastCalledWith(
      '/api/v1/standard-plugins/installations/installation/recover',
      { expectedControlVersion: 4 }
    )
  );
  await waitFor(() => expect(screen.queryByRole('button', { name: '恢复安装' })).toBeNull());
  expect(screen.getByRole('switch', { name: '启用插件' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps the authorization draft when the post-command state read fails and requires refresh', async () => {
  let readFailure = false;
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path.includes('approvals')) return { data: [] } as never;
    if (readFailure) throw new Error('offline');
    return [snapshot] as never;
  });
  vi.mocked(apiCommand).mockImplementation(async () => {
    readFailure = true;
    throw new ApiError(0, 'offline');
  });
  show();
  fireEvent.change(await screen.findByLabelText('Calendar 允许的 IP 地址'), {
    target: { value: 'kept_draft' }
  });
  fireEvent.click(screen.getByRole('switch', { name: '启用插件' }));
  await screen.findByText('无法确认最新安装状态。已有内容已保留，请刷新后继续。');
  expect(screen.getByDisplayValue('kept_draft')).toBeTruthy();
  expect((screen.getByRole('switch', { name: '启用插件' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  readFailure = false;
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() =>
    expect((screen.getByRole('switch', { name: '启用插件' }) as HTMLButtonElement).disabled).toBe(
      false
    )
  );
  expect(screen.getByDisplayValue('kept_draft')).toBeTruthy();
});

it('takes a partially active memory plugin through disable, explicit authorization and enable', async () => {
  const memory = {
    ...structuredClone(snapshot),
    revision: {
      ...snapshot.revision,
      packageKey: 'linkeemem',
      components: [{ ...snapshot.revision.components[0]!, name: 'LinkeeMem', id: 'mcp:linkeemem' }]
    },
    control: {
      phase: 'idle',
      acquisitions: [{ componentId: 'mcp:linkeemem', failure: 'connection_approval_required' }]
    }
  };
  memory.installation.observedState = 'partially_active';
  vi.mocked(apiGet).mockImplementation(async (path) => {
    if (path.includes('approvals'))
      return {
        data: approved
          ? [
              {
                installationId: 'installation',
                componentId: 'mcp:linkeemem',
                packageDigest: 'digest',
                status: 'approved',
                tools: [],
                addresses: ['203.0.113.1'],
                revision: 1
              }
            ]
          : []
      } as never;
    return [memory] as never;
  });
  vi.mocked(apiCommand).mockImplementation(async (path) => {
    if (path.endsWith('/disable') || path.endsWith('/enable')) {
      memory.installation.observedState = path.endsWith('/disable')
        ? 'installed_disabled'
        : 'active';
      memory.control.acquisitions = [];
      memory.installation.controlVersion++;
    } else if (path.endsWith('/approvals')) approved = true;
    return {} as never;
  });
  show(true);
  await screen.findByRole('heading', { name: '此版本尚未授权' });
  expect(screen.getByText('https://calendar.example/mcp')).toBeTruthy();
  expect(screen.queryByText('移除安装')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(apiCommand).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '停用并配置授权' }));
  const addresses = await screen.findByLabelText('LinkeeMem 允许的 IP 地址');
  expect(apiCommand).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/standard-plugins/installations/installation/disable',
    { expectedControlVersion: 3 }
  );
  fireEvent.change(addresses, { target: { value: '203.0.113.1' } });
  fireEvent.change(screen.getByLabelText('LinkeeMem 连接凭据'), {
    target: { value: 'test-credential' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存连接配置' }));
  await screen.findByRole('heading', { name: '授权已保存' });
  expect(apiCommand).toHaveBeenCalledTimes(2);
  expect(apiCommand).toHaveBeenLastCalledWith(
    '/api/v1/mcp/approvals',
    expect.objectContaining({
      installationId: 'installation',
      componentId: 'mcp:linkeemem',
      packageDigest: 'digest',
      expectedRevision: null,
      headers: { Authorization: 'Bearer test-credential' }
    })
  );
  fireEvent.click(screen.getByRole('button', { name: '启用服务' }));
  await screen.findByRole('heading', { name: '插件已启用' });
  expect(apiCommand).toHaveBeenLastCalledWith(
    '/api/v1/standard-plugins/installations/installation/enable',
    { expectedControlVersion: 4 }
  );
});

it('only requests deletion of local package files after the user selects it', async () => {
  const fallback = vi.mocked(apiGet).getMockImplementation()!;
  vi.mocked(apiGet).mockImplementation((path, options) =>
    path === '/api/v1/standard-plugins/installations'
      ? Promise.resolve([{ ...snapshot, localFilesRemovable: true }] as never)
      : fallback(path, options)
  );
  show();
  fireEvent.click(await screen.findByRole('button', { name: '移除安装' }));
  const dialog = within(await screen.findByRole('dialog', { name: '移除安装' }));
  const removeFiles = dialog.getByRole('checkbox', {
    name: '同时删除 KeeCo 中的本地安装包和缓存文件'
  }) as HTMLInputElement;
  expect(removeFiles.checked).toBe(false);
  fireEvent.click(removeFiles);
  fireEvent.click(dialog.getByRole('button', { name: '移除安装' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/standard-plugins/installations/installation/revoke',
      {
        expectedControlVersion: 3,
        removeLocalFiles: true
      }
    )
  );
});
