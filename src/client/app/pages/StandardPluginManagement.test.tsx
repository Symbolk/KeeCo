import { App } from '@keeco/components/basic';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet } from '../../shared/api/client';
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
        <App>
          <StandardPluginManagement packageKey="calendar" />
        </App>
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

it('saves a bearer credential, reloads its non-secret method, and preserves it on later edits', async () => {
  show();
  const addresses = await screen.findByLabelText('Calendar 允许的 IP 地址');
  fireEvent.change(addresses, { target: { value: '203.0.113.1' } });
  fireEvent.change(screen.getByLabelText('Calendar 允许的工具名'), { target: { value: 'read' } });
  await selectOption(screen.getByRole('combobox', { name: 'Calendar 凭据方式' }), 'Bearer Token');
  fireEvent.change(screen.getByLabelText('Calendar 连接凭据'), {
    target: { value: 'isolated-secret' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存连接授权' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({
        headers: { Authorization: 'Bearer isolated-secret' },
        expectedRevision: null
      })
    )
  );
  await screen.findByText('连接已授权');
  cleanup();
  show();
  await screen.findByText('连接已授权');
  expect(screen.queryByDisplayValue('isolated-secret')).toBeNull();
  expect(screen.getByRole('heading', { name: '连接授权' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Calendar 允许的工具名'), {
    target: { value: 'read, search' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存连接授权' }));
  await waitFor(() =>
    expect(apiCommand).toHaveBeenLastCalledWith(
      '/api/v1/mcp/approvals',
      expect.objectContaining({
        headers: {},
        preserveCredentials: true,
        expectedRevision: 1,
        tools: ['read', 'search']
      })
    )
  );
});

it('keeps installation controls accessible when approval reads fail', async () => {
  approvalFailure = true;
  show();
  await screen.findByText('无法读取连接授权');
  expect((screen.getByRole('button', { name: '启用插件' }) as HTMLButtonElement).disabled).toBe(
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
  fireEvent.change(screen.getByLabelText('Calendar 允许的工具名'), { target: { value: 'read' } });
  await selectOption(screen.getByRole('combobox', { name: 'Calendar 凭据方式' }), 'API Key');
  fireEvent.change(screen.getByLabelText('Calendar 连接凭据'), {
    target: { value: 'retry-secret' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存连接授权' }));
  await screen.findByRole('alert');
  expect(screen.getByDisplayValue('retry-secret')).toBeTruthy();
  expect(apiCommand).toHaveBeenCalledWith(
    '/api/v1/mcp/approvals',
    expect.objectContaining({ headers: { 'X-API-Key': 'retry-secret' } })
  );
});
