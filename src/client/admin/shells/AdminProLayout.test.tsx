import { App, ConfigProvider } from 'antd';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { buildCenterNavigation, buildTenantNavigation } from '../navigation';
import { AdminProLayout } from './AdminProLayout';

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

describe('AdminProLayout', () => {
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

  it('renders Pro mix shell and hands surface navigation to the account menu', () => {
    render(
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/center/workspaces']}>
            <AdminProLayout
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
            </AdminProLayout>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    );

    expect(document.querySelector('.admin-pro-layout-root')).not.toBeNull();
    expect(document.querySelector('[data-pro-layout="mix"]')).not.toBeNull();
    expect(screen.getByTestId('account-menu')).not.toBeNull();
    expect(screen.getByTestId('account-menu').getAttribute('data-current')).toBe('platform');

    const breadcrumb = document.querySelector('.admin-pro-header-breadcrumb');
    expect(breadcrumb).not.toBeNull();
    expect(breadcrumb?.textContent).toContain('平台控制台');
    expect(breadcrumb?.textContent).toContain('租户 / 工作区');

    const searchInput = screen.getByRole('combobox', { name: '搜索菜单、资源' });
    expect(searchInput.closest('.admin-pro-header-search-slot')).not.toBeNull();

    const docsButton = screen.getByRole('link', { name: '文档中心' });
    expect(docsButton.getAttribute('href')).toBe('/docs/platform/workbench/workspaces');
  });

  it('keeps the Pro menu classes so the collapsed sider still shows icons', async () => {
    render(
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/tenant/agent/packages?tid=tenant-1']}>
            <AdminProLayout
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
            </AdminProLayout>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    );

    const expandedMenu = document.querySelector('.ant-pro-sider .ant-menu');
    expect(expandedMenu?.className).toContain('ant-pro-base-menu-inline');

    const collapseButton = document.querySelector('.ant-pro-sider-collapsed-button');
    expect(collapseButton).not.toBeNull();
    // ProLayout defers its onCollapse callback with queueMicrotask.
    await act(async () => {
      fireEvent.click(collapseButton as Element);
      await Promise.resolve();
    });

    expect(document.querySelector('.admin-pro-layout-root')?.className).toContain(
      'admin-pro-layout-root-collapsed'
    );

    // antd hides `.ant-menu-title-content` on a collapsed menu, and Pro renders
    // the item icon inside it. Only Pro's own `-collapsed` class brings the icon
    // back, so losing these classes empties the whole rail.
    const collapsedMenu = document.querySelector('.ant-pro-sider .ant-menu');
    expect(collapsedMenu?.className).toContain('ant-menu-inline-collapsed');
    expect(collapsedMenu?.className).toContain('ant-pro-base-menu-vertical');
    expect(collapsedMenu?.className).toContain('ant-pro-base-menu-vertical-collapsed');
    expect(document.querySelectorAll('.ant-pro-sider .ant-menu-item').length).toBeGreaterThan(0);
  });

  it('keeps Workflow management selected on the workflow editor route', () => {
    render(
      <ConfigProvider>
        <App>
          <MemoryRouter initialEntries={['/tenant/workflow?tid=tenant-1&id=workflow-1']}>
            <AdminProLayout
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
            </AdminProLayout>
          </MemoryRouter>
        </App>
      </ConfigProvider>
    );

    const menuItem = screen.getByRole('link', { name: '工作流管理' }).closest('.ant-menu-item');
    expect(menuItem?.className).toContain('ant-menu-item-selected');
  });
});
