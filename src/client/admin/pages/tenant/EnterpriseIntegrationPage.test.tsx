// @vitest-environment jsdom

import { App } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import EnterpriseIntegrationPage from './EnterpriseIntegrationPage';

// The new access flow is exercised against real APIs in the isolated browser
// suite; these tests retain their provider-binding and email-domain boundary.
vi.mock('./EnterpriseAccessSettings', () => ({ default: () => null }));

const enterpriseState = vi.hoisted(() => ({
  settings: [] as Array<Record<string, unknown>>
}));

vi.mock('../../routing', () => ({
  useAdminRouteQuery: () => ({ tid: 'tenant-a', section: '' })
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key })
}));

vi.mock('@keeco/shared/auth', () => ({
  useCan: () => true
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
    error: null,
    data: ['example.com'],
    refetch: vi.fn()
  })),
  useReplaceTenantEmailDomains: vi.fn(() => ({ isPending: false, mutateAsync: vi.fn() }))
}));

afterEach(() => {
  cleanup();
  enterpriseState.settings = [];
});

describe('EnterpriseIntegrationPage responsibilities', () => {
  it('renders one binding card per provider with intro copy and a bind action', () => {
    renderPage();

    for (const provider of ['feishu', 'dingtalk', 'wecom']) {
      expect(screen.getByText(`settings.enterprise.providers.${provider}.short`)).toBeTruthy();
      expect(screen.getByText(`settings.enterprise.providers.${provider}.intro`)).toBeTruthy();
    }
    expect(
      screen.getAllByText('settings.enterprise.providerBindNow').length
    ).toBeGreaterThanOrEqual(3);
  });

  it('shows the bound corp id with edit and unbind actions for a bound provider', () => {
    enterpriseState.settings = [
      {
        tenantId: 'tenant-a',
        provider: 'feishu',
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
    expect(screen.getByText('settings.enterprise.providerEdit')).toBeTruthy();
    expect(screen.getAllByText('settings.enterprise.unbind').length).toBeGreaterThan(0);
    // 钉钉 / 企业微信 仍未绑定，保持绑定表单。
    expect(screen.getAllByText('settings.enterprise.providerBindNow').length).toBe(2);
  });

  it('renders the email domains card with current domains', () => {
    renderPage();

    expect(screen.getByText('settings.enterprise.emailDomainsTitle')).toBeTruthy();
    expect(screen.getByText('settings.enterprise.emailDomainsIntro')).toBeTruthy();
    expect(screen.getByText('example.com')).toBeTruthy();
  });
});

function renderPage() {
  const view = render(
    <App>
      <EnterpriseIntegrationPage />
    </App>
  );
  fireEvent.click(screen.getByRole('tab', { name: '登录与连接' }));
  return view;
}
