import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { apiGet } from '@keeco/shared/api/client';
import { FeishuPluginPermissions } from './FeishuPluginPermissions';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    user: { kind: 'local-owner', accountId: 'account', tenantId: 'tenant', id: 'member' }
  })
}));
vi.mock('@keeco/plugins/builtin/connections/feishu/client', () => ({
  FeishuConnectionDialog: ({ renewAccount }: { renewAccount: { id: string } }) => (
    <div role="dialog">{renewAccount.id}</div>
  )
}));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: vi.fn() }));
vi.mock('@keeco/plugins/builtin/connections/client/GenericConnectionDialog', () => ({
  GenericConnectionDialog: (props: { connectionId?: string; requestedScopes: string[] }) => (
    <output>
      {props.connectionId} {props.requestedScopes.join(' ')}
    </output>
  )
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('uses scope alternatives, retains unreported states, and requests incremental consent for the exact connection', async () => {
  vi.mocked(apiGet).mockResolvedValue({
    identities: [
      { id: 'user-1', kind: 'user', label: '张明', clientId: 'cli_1', tenantKey: 'tenant-a' }
    ],
    selectedId: 'user-1',
    userBinding: {
      connectionId: 'user-1',
      appId: 'app-1',
      authMethod: 'device-code',
      grantedScopes: ['docx:document']
    },
    account: { label: '张明', status: 'active', scopes: ['docx:document'] },
    platform: {
      status: 'verified',
      clientId: 'cli_1',
      checkedAt: '2026-11-13T08:00:00Z',
      scopes: [
        { scopeName: 'docx:document', grantStatus: 1 },
        { scopeName: 'task:task:read', grantStatus: 2 },
        { scopeName: 'extra:unmapped', grantStatus: 1 }
      ]
    },
    features: [
      {
        id: 'doc',
        title: '读取飞书文档',
        requiredScopes: [],
        requiredScopeAlternatives: [['docx:document:readonly'], ['docx:document']],
        userAuthorization: true
      },
      {
        id: 'task',
        title: '读取飞书任务',
        requiredScopes: ['task:task:read'],
        userAuthorization: true
      },
      {
        id: 'approval',
        title: '读取飞书原生审批',
        requiredScopes: ['approval:approval:readonly'],
        userAuthorization: false
      }
    ]
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <FeishuPluginPermissions installationId="installed" />
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByText('按功能查看权限'));
  const doc = within(screen.getByText('读取飞书文档').closest('li')!);
  expect(doc.getByText('已授权')).toBeTruthy();
  expect(doc.getByText('已开通')).toBeTruthy();
  const approval = within(screen.getByText('读取飞书原生审批').closest('li')!);
  expect(approval.getByText('飞书未报告')).toBeTruthy();
  expect(approval.getByText('使用应用身份')).toBeTruthy();
  const task = within(screen.getByText('读取飞书任务').closest('li')!);
  expect(task.getByText('未开通')).toBeTruthy();
  expect(task.getByText('缺少授权')).toBeTruthy();
  fireEvent.click(task.getByRole('button', { name: '补充授权' }));
  expect(screen.getByRole('dialog').textContent).toContain(
    'user-1 task:task:read offline_access docx:document'
  );
  expect(screen.getByText('extra:unmapped')).toBeTruthy();
  expect(apiGet).toHaveBeenCalledWith(
    '/api/v1/standard-plugins/installations/installed/feishu-permissions',
    expect.anything()
  );
});

it.each([
  { state: 'empty', action: '开始授权', scopes: 'offline_access' },
  { state: 'expired', action: '重新授权', scopes: 'user-1 offline_access calendar:calendar:read' },
  { state: 'legacy', action: '重新授权', scopes: '' }
])(
  'uses the matching recovery path in the $state account summary on the detail page',
  async ({ state, action, scopes }) => {
    const existing = state !== 'empty';
    vi.mocked(apiGet).mockResolvedValue({
      identities: existing ? [{ id: 'user-1', kind: 'user', label: '用户946962' }] : [],
      selectedId: existing ? 'user-1' : null,
      account: existing ? { label: '用户946962', status: 'expired', scopes: [] } : null,
      ...(state === 'legacy' ? { legacyConnectionId: 'user-1' } : {}),
      ...(state === 'expired'
        ? {
            userBinding: {
              connectionId: 'user-1',
              appId: 'app-1',
              authMethod: 'device-code',
              grantedScopes: ['calendar:calendar:read']
            }
          }
        : {}),
      platform: { status: 'unconnected' },
      features: []
    });
    render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <FeishuPluginPermissions installationId="installed" management={false} />
        </QueryClientProvider>
      </MemoryRouter>
    );
    const trigger = await screen.findByRole('button', {
      name: action
    });
    expect(screen.queryAllByText('用户946962')).toHaveLength(existing ? 1 : 0);
    expect(screen.queryByRole('button', { name: '连接应用身份' })).toBeNull();
    if (state === 'legacy') {
      fireEvent.click(trigger);
      expect(screen.getByRole('dialog').textContent).toBe('user-1');
    } else {
      fireEvent.click(trigger);
      expect(within(screen.getByRole('dialog')).getByRole('status').textContent?.trim()).toBe(
        scopes
      );
    }
  }
);
