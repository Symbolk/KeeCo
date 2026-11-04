import { App, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter } from 'react-router-dom';
import { buildCenterNavigation, buildTenantNavigation } from '../navigation';
import { AdminPageTabs } from './AdminPageTabs';
import { AdminConsoleLayout } from './AdminConsoleLayout';

vi.mock('@keeco/shared/branding', () => ({
  useBranding: () => ({
    profile: {
      productName: 'KeeCo',
      logo: '/logo.svg',
      logo_mark: '/mark.svg'
    }
  }),
  resolveBrandingAsset: (_profile: unknown, key: string) =>
    key === 'logo_mark' ? '/mark.svg' : '/logo.svg'
}));

vi.mock('@keeco/components/basic', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/components/basic')>()),
  PageErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>
}));

vi.mock('./SidebarAccountMenu', () => ({
  SidebarAccountMenu: ({
    surfaceNavigation
  }: {
    surfaceNavigation: { current: string; docsHref: string };
  }) => (
    <button type="button" data-testid="account-menu" data-current={surfaceNavigation.current}>
      account
      <a href={surfaceNavigation.docsHref}>文档中心</a>
    </button>
  )
}));

describe('AdminConsoleLayout', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false
      })
    });
  });

  afterEach(cleanup);

  it('keeps the header, navigation and tab strip outside the route page', () => {
    render(
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/center/workspaces']}>
            <AdminConsoleLayout
              surface="platform"
              activeKey="tenants"
              items={buildCenterNavigation()}
              rootLabel="平台控制台"
              ariaLabel="平台控制台导航"
              pageLabel="平台控制台"
              account={{
                user: null,
                onLogout: () => undefined
              }}
            >
              <div>content</div>
            </AdminConsoleLayout>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    );

    const main = screen.getByRole('main', { name: '租户 / 工作区' });
    expect(main.textContent).toContain('content');
    expect(main.contains(screen.getByRole('banner'))).toBe(false);
    expect(main.contains(screen.getByRole('navigation'))).toBe(false);
    expect(main.contains(screen.getByRole('tablist'))).toBe(false);
    expect(screen.getByRole('tab', { name: '租户 / 工作区' }).getAttribute('aria-selected')).toBe(
      'true'
    );
    expect(screen.queryByRole('button', { name: /关闭标签页/ })).toBeNull();
    expect(screen.getByTestId('account-menu').getAttribute('data-current')).toBe('platform');
    expect(screen.getByRole('textbox', { name: '搜索管理页面' })).toBeTruthy();
    const docsButton = screen.getByRole('link', { name: '文档中心' });
    expect(docsButton.getAttribute('href')).toBe('/docs/platform/workbench/workspaces');
  });

  it('updates the open editor tab when a draft deep link resolves to its canonical URL', () => {
    render(
      <MemoryRouter initialEntries={['/tenant/models?tid=one&create=provider-model']}>
        <AdminPageTabs
          activeKey="models"
          labels={new Map([['models', '模型']])}
          detail="新增模型"
        />
        <Link to="/tenant/models/new?tid=one&create=provider-model" replace>
          打开编辑页
        </Link>
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('link', { name: '打开编辑页' }));
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: '新增模型' }).getAttribute('aria-selected')).toBe(
      'true'
    );
  });

  it('collapses the navigation without moving the page or replacing its chrome', async () => {
    render(
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/tenant/agent/packages?tid=tenant-1']}>
            <AdminConsoleLayout
              surface="admin"
              activeKey="agent-packages"
              items={buildTenantNavigation('tenant-1')}
              rootLabel="租户控制台"
              ariaLabel="租户控制台导航"
              pageLabel="租户控制台"
              excludedGroups={['platform-settings']}
              account={{
                user: null,
                onLogout: () => undefined
              }}
            >
              <div>content</div>
            </AdminConsoleLayout>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    );

    const toggle = screen.getByRole('button', { name: '管理导航' });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByRole('main').textContent).toContain('content');
    fireEvent.click(toggle);
    expect(screen.getByRole('navigation')).toBeTruthy();
  });

  it('keeps Workflow management selected on the workflow editor route', () => {
    render(
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/tenant/workflow?tid=tenant-1&id=workflow-1']}>
            <AdminConsoleLayout
              surface="admin"
              activeKey="workflows"
              items={buildTenantNavigation('tenant-1')}
              rootLabel="租户控制台"
              ariaLabel="租户控制台导航"
              pageLabel="租户控制台"
              account={{
                user: null,
                onLogout: () => undefined
              }}
            >
              <div>workflow editor</div>
            </AdminConsoleLayout>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    );

    const menuItem = screen.getByRole('link', { name: '工作流管理' }).closest('.ant-menu-item');
    expect(menuItem?.className).toContain('ant-menu-item-selected');
  });
});
