import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, matchRoutes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCenterNavigation, buildTenantNavigation } from './navigation';
import { getAdminMenuLayout } from './shells/AdminConsoleMenu';
import { restoredManagementCapabilities } from '../shared/menu/restoredCapabilities';
import { adminRouteChildren } from './routes';
import CenterLandingPage from './pages/center/CenterLandingPage';
import { enterpriseCapabilities } from './pages/EnterpriseCapabilityPendingPage';

const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { roles: auth.permissions } }),
  hasPermission: (roles: string[], permission: string) => roles.includes(permission),
  ExternalRedirect: () => null
}));
vi.mock('@keeco/shared/auth/core', () => ({
  RequirePermission: ({ children, perm }: { children: React.ReactNode; perm: string }) =>
    auth.permissions.includes(perm) ? children : <div>无权访问</div>,
  RequireAnyPermission: ({ children, perms }: { children: React.ReactNode; perms: string[] }) =>
    perms.some((perm) => auth.permissions.includes(perm)) ? children : <div>无权访问</div>
}));

describe('management menu availability', () => {
  beforeEach(() => {
    auth.permissions = [];
  });

  it('keeps backed pages and required enterprise capabilities and gives every menu exactly one visible parent', () => {
    const center = buildCenterNavigation();
    const tenant = buildTenantNavigation('tenant-a');
    expect(center).toHaveLength(13);
    expect(tenant).toHaveLength(35);
    expect(tenant.find((item) => item.key === 'session-monitor')).toMatchObject({
      group: 'agent-apps',
      to: '/tenant/session-monitor?tid=tenant-a'
    });
    for (const [view, items] of [
      ['center', center],
      ['tenant', tenant]
    ] as const) {
      const layoutKeys = getAdminMenuLayout(view).flatMap((node) =>
        'itemKey' in node ? [node.itemKey] : node.children.map((child) => child.itemKey)
      );
      expect(new Set(layoutKeys).size).toBe(layoutKeys.length);
      expect(layoutKeys.sort()).toEqual(items.map((item) => item.key).sort());
    }
    expect(tenant.find((item) => item.key === 'agent-runtime-observability')).toBeDefined();
    expect(tenant.find((item) => item.key === 'usage')?.to).toBe('/tenant/usage?tid=tenant-a');
    // WP12 步骤 5 运维页: present, and gated on the sandbox.read ops permission.
    expect(tenant.find((item) => item.key === 'interaction-ops')?.requiredAnyPermissions).toEqual([
      'sandbox.read'
    ]);
    // Computer Use 引导页（slice ①）: same ops permission family.
    expect(
      tenant.find((item) => item.key === 'computer-use-guide')?.requiredAnyPermissions
    ).toEqual(['sandbox.read']);
    // 企业 overlay 配置页（slice ②）: member discovery view — writes are
    // server-gated tenant_admin acts, so no client permission gate.
    expect(tenant.find((item) => item.key === 'interaction-endpoints')).toBeDefined();
    expect(tenant.find((item) => item.key === 'interaction-devices')).toBeDefined();
    expect(
      tenant.find((item) => item.key === 'interaction-endpoints')?.requiredAnyPermissions
    ).toBeUndefined();
    expect(
      tenant.find((item) => item.key === 'interaction-devices')?.requiredAnyPermissions
    ).toBeUndefined();
    // 节点配对引导（slice ③）: account-owner scoped, no tenant permission gate.
    expect(
      tenant.find((item) => item.key === 'node-pairing')?.requiredAnyPermissions
    ).toBeUndefined();
  });

  it.each(restoredManagementCapabilities.filter((item) => item.scope !== 'platform' || item.path))(
    'restores $scope/$path with its unavailable state and access control',
    ({ scope, path, name, status, permissions }) => {
      auth.permissions = permissions ?? ['workspace.access'];
      const pathname = `/${scope === 'platform' ? 'center' : 'tenant'}${path ? `/${path}` : ''}`;
      const route = matchRoutes(adminRouteChildren, pathname)?.at(-1)?.route;
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      render(<MemoryRouter initialEntries={[pathname]}>{route?.element}</MemoryRouter>);
      expect(screen.getByText(`${name}暂不可用`)).toBeTruthy();
      expect(screen.getByText(status)).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    }
  );

  it.each(['/center/instances', '/center/usage', '/tenant/quotas', '/tenant/sandboxes'])(
    'guards restored direct URL %s',
    (path) => {
      const route = matchRoutes(adminRouteChildren, path)?.at(-1)?.route;
      render(<MemoryRouter initialEntries={[path]}>{route?.element}</MemoryRouter>);
      expect(screen.getByText('无权访问')).toBeTruthy();
    }
  );

  it.each([
    ['/center/audit', 'platform-audit', 'platform.audit.view'],
    ['/tenant/audit', 'tenant-audit', 'audit.view'],
    ['/tenant/default-password', 'default-password', 'user.create'],
    ['/tenant/exchange-rates', 'exchange-rates', 'workspace.access']
  ] as const)('preserves %s with an honest unavailable state', (path, capability, permission) => {
    auth.permissions = [permission];
    const route = matchRoutes(adminRouteChildren, path)?.at(-1)?.route;
    const content = enterpriseCapabilities[capability];
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(<MemoryRouter initialEntries={[path]}>{route?.element}</MemoryRouter>);
    expect(screen.getByText(`${content.name}暂不可用`)).toBeTruthy();
    expect(screen.getByText(content.status)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it.each(['/center/audit', '/tenant/audit', '/tenant/default-password'])(
    'guards direct access to %s',
    (path) => {
      const route = matchRoutes(adminRouteChildren, path)?.at(-1)?.route;
      render(<MemoryRouter initialEntries={[path]}>{route?.element}</MemoryRouter>);
      expect(screen.getByText('无权访问')).toBeTruthy();
    }
  );

  it.each([
    [['platform.catalog.manage'], '/center/model-specs'],
    [['platform.audit.view'], '/center/audit']
  ] as const)('lands on an available page for %j', (permissions, expected) => {
    auth.permissions = [...permissions];
    render(
      <MemoryRouter initialEntries={['/center']}>
        <Routes>
          <Route path="/center" element={<CenterLandingPage />} />
          <Route path={expected} element={<div>可访问的平台页面</div>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('可访问的平台页面')).toBeTruthy();
  });

  it('keeps the platform operator on the restored overview instead of redirecting to tenants', () => {
    auth.permissions = ['tenant.manage'];
    render(
      <MemoryRouter initialEntries={['/center']}>
        <CenterLandingPage />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: '租户 / 工作区' }).getAttribute('href')).toBe(
      '/center/workspaces'
    );
    expect(screen.queryByRole('link', { name: '标准模型资产' })).toBeNull();
    expect(screen.getByText('当前无法查询平台统计和运行状态。')).toBeTruthy();
  });

  it('does not redirect an operator with no permissions into a forbidden page', () => {
    render(
      <MemoryRouter initialEntries={['/center']}>
        <CenterLandingPage />
      </MemoryRouter>
    );
    expect(screen.getByText('当前身份暂无可用的平台管理功能')).toBeTruthy();
    expect(screen.getByRole('link', { name: '返回桌面' })).toBeTruthy();
  });
});
