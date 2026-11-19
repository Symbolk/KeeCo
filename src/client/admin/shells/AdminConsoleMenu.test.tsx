import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { buildCenterNavigation, buildTenantNavigation } from '../navigation';
import { AdminConsoleMenu } from './AdminConsoleMenu';

describe('AdminConsoleMenu', () => {
  afterEach(cleanup);

  it('renders Ant Design selected state and navigates to the chosen center item', () => {
    render(
      <MemoryRouter initialEntries={['/center/workspaces']}>
        <AdminConsoleMenu
          activeKey="tenants"
          ariaLabel="平台控制台菜单"
          collapsed={false}
          items={buildCenterNavigation()}
        />
        <LocationProbe />
      </MemoryRouter>
    );

    const menu = screen.getByRole('menu', { name: '平台控制台菜单' });
    expect(menu.classList.contains('ant-menu-inline')).toBe(true);
    expect(screen.getByRole('menuitem', { name: '企业' }).classList).toContain(
      'ant-menu-item-selected'
    );

    fireEvent.click(screen.getByRole('menuitem', { name: '域名与准入' }));
    expect(screen.getByTestId('location').textContent).toBe('/center/login-hosts');
  });

  it('renders the standard model asset entry in the platform center menu', () => {
    render(
      <MemoryRouter initialEntries={['/center']}>
        <AdminConsoleMenu
          activeKey="model-specs"
          ariaLabel="平台控制台菜单"
          collapsed={false}
          items={buildCenterNavigation()}
        />
        <LocationProbe />
      </MemoryRouter>
    );

    expect(
      screen.getByRole('menuitem', { name: 'AI 资源供给' }).getAttribute('aria-expanded')
    ).toBe('true');
    fireEvent.click(screen.getByRole('menuitem', { name: '标准模型资产' }));
    expect(screen.getByTestId('location').textContent).toBe('/center/model-specs');
  });

  it('uses the collapsed Ant Design menu and can omit tenant-only groups', () => {
    render(
      <MemoryRouter>
        <AdminConsoleMenu
          activeKey="overview"
          ariaLabel="租户控制台菜单"
          collapsed
          excludedGroups={['platform-settings']}
          items={buildTenantNavigation('tenant-1')}
        />
      </MemoryRouter>
    );

    const menu = screen.getByRole('menu', { name: '租户控制台菜单' });
    expect(menu.classList.contains('ant-menu-inline-collapsed')).toBe(true);
    expect(screen.queryByRole('menuitem', { name: '基础设置' })).toBeNull();
  });

  it('renders the tenant model domain as a real Ant Design submenu', () => {
    render(
      <MemoryRouter>
        <AdminConsoleMenu
          activeKey="endpoints"
          ariaLabel="租户控制台菜单"
          collapsed={false}
          excludedGroups={['platform-settings']}
          items={buildTenantNavigation('tenant-1')}
        />
      </MemoryRouter>
    );

    const submenu = screen.getByRole('menuitem', { name: '模型与供应商' });
    expect(submenu.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('menuitem', { name: '供应商' })).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: '模型' })).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: '模型请求' })).not.toBeNull();
    // 语音识别与安全暂不在控制台展示（入口隐藏，路由保留）。
    expect(screen.queryByRole('menuitem', { name: '语音识别' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '安全' })).toBeNull();
  });

  it('keeps runtime monitoring in the sidebar without restoring execution history', () => {
    render(
      <MemoryRouter initialEntries={['/tenant?tid=tenant-1']}>
        <AdminConsoleMenu
          activeKey="agent-runtime-observability"
          ariaLabel="租户控制台菜单"
          collapsed={false}
          excludedGroups={['platform-settings']}
          items={buildTenantNavigation('tenant-1')}
        />
        <LocationProbe />
      </MemoryRouter>
    );

    expect(
      screen.getByRole('menuitem', { name: '智能体与应用' }).getAttribute('aria-expanded')
    ).toBe('true');
    expect(screen.queryByRole('menuitem', { name: '执行历史' })).toBeNull();

    fireEvent.click(screen.getByRole('menuitem', { name: '运行监控' }));
    expect(screen.getByTestId('location').textContent).toBe('/tenant/agent/observability');
  });

  it('renders user management and login records under organization access', () => {
    render(
      <MemoryRouter>
        <AdminConsoleMenu
          activeKey="login-events"
          ariaLabel="租户控制台菜单"
          collapsed={false}
          excludedGroups={['platform-settings']}
          items={buildTenantNavigation('tenant-1')}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole('menuitem', { name: '组织与访问' }).getAttribute('aria-expanded')).toBe(
      'true'
    );
    expect(screen.getByRole('menuitem', { name: '用户管理' })).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: '登录记录' })).not.toBeNull();
  });
});

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
}
