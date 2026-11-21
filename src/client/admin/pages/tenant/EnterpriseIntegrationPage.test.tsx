// @vitest-environment jsdom

import { App } from '@keeco/components/basic';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EnterpriseIntegrationPage from './EnterpriseIntegrationPage';

// The new access flow is exercised against real APIs in the isolated browser
// suite; these tests retain their provider-binding and email-domain boundary.
vi.mock('./EnterpriseAccessSettings', () => ({ default: () => null }));

const enterpriseState = vi.hoisted(() => ({
  settings: [] as Array<Record<string, unknown>>,
  canManage: true,
  domainError: null as { status: number; message: string } | null
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));

vi.mock('@keeco/shared/auth', () => ({
  useCan: (permission: string) => permission === 'user.create' && enterpriseState.canManage
}));

vi.mock('@keeco/shared/hooks', () => ({
  useEnterpriseAuthSettings: vi.fn(() => ({
    isLoading: false,
    error: null,
    data: enterpriseState.settings,
    refetch: vi.fn()
  })),
  useUpdateEnterpriseAuthSettings: vi.fn(() => ({ isPending: false, mutateAsync: vi.fn() })),
  useTenantEmailDomains: vi.fn(() => ({
    isLoading: false,
    error: enterpriseState.domainError,
    data: ['example.com'],
    refetch: vi.fn()
  })),
  useReplaceTenantEmailDomains: vi.fn(() => ({ isPending: false, mutateAsync: vi.fn() }))
}));

afterEach(() => {
  cleanup();
  enterpriseState.settings = [];
  enterpriseState.canManage = true;
  enterpriseState.domainError = null;
});

describe('EnterpriseIntegrationPage responsibilities', () => {
  it('renders each provider with its binding action', () => {
    renderPage();

    for (const provider of ['飞书', '钉钉', '企业微信']) {
      expect(screen.getByRole('button', { name: provider })).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: '飞书' }));
    expect(screen.getByRole('button', { name: '保存绑定' }).hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: '解除企业绑定' })).toBeNull();
  });

  it('shows the bound corp id with edit and unbind actions for a bound provider', () => {
    enterpriseState.settings = [
      {
        tenantId: 'tenant-a',
        provider: 'feishu',
        orgSyncProvider: 'feishu',
        enabled: true,
        corpId: 'cli_a1b2c3',
        clientId: '',
        redirectUri: '',
        scope: '',
        authUrl: '',
        tokenUrl: '',
        userInfoUrl: '',
        extraConfig: {},
        hasClientSecret: false
      }
    ];
    renderPage();

    expect(screen.getByText('cli_a1b2c3')).toBeTruthy();
    expect(screen.getByText('可发起同步')).toBeTruthy();
    expect(screen.getAllByText('不可用')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '飞书' }));
    expect(screen.getByDisplayValue('cli_a1b2c3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '解除企业绑定' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('不会解除个人账号自己的飞书登录方式。')).toBeTruthy();
  });

  it('shows a bound provider without a directory adapter as unavailable in both views', () => {
    enterpriseState.settings = [
      { tenantId: 'tenant-a', provider: 'dingtalk', enabled: true, corpId: 'demo' }
    ];
    renderPage();
    expect(screen.getByText('当前不支持')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '钉钉' }));
    expect(screen.getByText('当前不支持')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '团队与成员' })).toBeNull();
  });

  it('renders the email domains card with current domains', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: '允许登录邮箱域' })).toBeTruthy();
    expect(screen.getByText(/不改变个人账号/)).toBeTruthy();
    expect(screen.getByText('example.com')).toBeTruthy();
  });
});

it('keeps disabled legacy provider identifiers unbound and conceals edit operations for read-only users', () => {
  enterpriseState.settings = [
    { tenantId: 'tenant-a', provider: 'feishu', enabled: false, corpId: 'old-corp' }
  ];
  enterpriseState.canManage = false;
  renderPage();
  expect(screen.queryByText('old-corp')).toBeNull();
  expect(screen.queryByRole('button', { name: '飞书' })).toBeNull();
  expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
});
it.each([
  [501, '当前服务尚不支持企业邮箱域规则。'],
  [503, '邮箱域规则暂不可用']
] as const)(
  'isolates unavailable domain policy status %d from provider bindings',
  (status, text) => {
    enterpriseState.domainError = { status, message: 'unavailable' };
    renderPage();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
    expect(screen.getByRole('button', { name: '飞书' })).toBeTruthy();
  }
);

function renderPage() {
  return render(
    <MemoryRouter
      initialEntries={['/console/enterprise-integration?tid=tenant-a&section=identity']}
    >
      <App>
        <EnterpriseIntegrationPage />
      </App>
    </MemoryRouter>
  );
}
