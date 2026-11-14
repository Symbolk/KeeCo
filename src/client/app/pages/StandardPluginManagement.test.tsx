import { App, ConfigProvider } from '@keeco/components/basic';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '../../shared/api/client';
import { ApiError } from '../../shared/api/errors';
import { selectOption } from '../../shared/test/selectOption';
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
function show() {
  return render(
    <MemoryRouter>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ConfigProvider theme={{ token: { motion: false } }}>
          <App>
            <StandardPluginManagement packageKey="calendar" />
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
  await selectOption(screen.getByRole('combobox', { name: 'Calendar MCP 协议版本' }), '2025-06-18');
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
        profile: '2025-06-18',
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
        profile: '2025-06-18'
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
