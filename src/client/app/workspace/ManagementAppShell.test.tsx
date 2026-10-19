import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ManagementAppShell from './ManagementAppShell';
import { DesktopWindowProvider } from '@keeco/components/advanced/DesktopWindowContext';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  beginScope: vi.fn(() => ({ changed: false, release: () => undefined })),
  clearCache: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: mocks.auth,
  LOGIN_CONTINUE_PATH: '/login/continue'
}));
vi.mock('@keeco/shared/api', () => ({
  beginActiveTenantScope: mocks.beginScope,
  clearTenantScopedCache: mocks.clearCache
}));

function Location() {
  const location = useLocation();
  return <output aria-label="当前路由">{location.pathname + location.search}</output>;
}

const systemAdmin = {
  status: 'authenticated',
  user: {
    id: 'user-1',
    tenantId: 'tenant-1',
    name: '管理员',
    roles: ['system_admin'],
    productSurface: 'web'
  }
};

function setup(path: string, options: { foreground?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let shell = (
    <Routes>
      <Route path="/tenant/*" element={<ManagementAppShell scope="tenant" />} />
      <Route path="/center" element={<ManagementAppShell scope="platform" />}>
        <Route path="branding" element={<div>品牌配置内容</div>} />
      </Route>
      <Route path="*" element={<Location />} />
    </Routes>
  );
  if (options.foreground !== undefined) {
    shell = (
      <DesktopWindowProvider
        value={{
          embedded: true,
          foreground: options.foreground,
          setCloseWarning: vi.fn(),
          preservesDestination: () => false
        }}
      >
        {shell}
      </DesktopWindowProvider>
    );
  }
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{shell}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  mocks.auth.mockReturnValue(systemAdmin);
  mocks.beginScope.mockClear();
  mocks.clearCache.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('ManagementAppShell（管理端窗口外壳）', () => {
  it('keeps single-page desktop apps focused on their content', () => {
    const { container } = setup('/center/branding', { foreground: true });
    expect(screen.getByText('品牌配置内容')).toBeTruthy();
    expect(container.querySelector('.management-shell-side')).toBeNull();
    expect(screen.queryByRole('button', { name: '收起侧栏' })).toBeNull();
  });

  it('keeps navigation for desktop apps with multiple destinations', () => {
    setup('/tenant/users?tid=t1', { foreground: true });
    expect(screen.getByRole('navigation', { name: '组织与访问菜单' })).toBeTruthy();
  });

  it('previews the full menu without mounting protected content or binding a tenant', () => {
    mocks.auth.mockReturnValue({ status: 'unauthenticated', user: null });
    const ProtectedPage = vi.fn(() => <div>受保护内容</div>);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/tenant/users?tid=t1']}>
          <Routes>
            <Route path="/tenant" element={<ManagementAppShell scope="tenant" catalogPreview />}>
              <Route path="users" element={<ProtectedPage />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(screen.getByRole('link', { name: /用户管理/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /默认初始密码/ })).toBeTruthy();
    expect(screen.getByText(/当前账号没有此页面的业务访问权限/)).toBeTruthy();
    expect(ProtectedPage).not.toHaveBeenCalled();
    expect(mocks.beginScope).not.toHaveBeenCalled();
  });
  it('renders the resolved application’s submenu with tenant-scoped links', () => {
    const { container } = setup('/tenant/users?tid=t1');
    const nav = screen.getByRole('navigation', { name: '组织与访问菜单' });
    const users = within(nav).getByRole('link', { name: /用户管理/ });
    expect(users.getAttribute('href')).toBe('/tenant/users?tid=t1');
    expect(users.className).toContain('is-active');
    expect(
      within(nav)
        .getByRole('link', { name: /团队与成员/ })
        .getAttribute('href')
    ).toBe('/tenant/teams?tid=t1');
    // 待接通入口保留标记。
    expect(within(nav).getByRole('link', { name: /默认初始密码/ }).textContent).toContain('待接通');
    expect(container.querySelector('.management-shell')?.getAttribute('data-scope')).toBe('tenant');
  });

  it('binds the global tenant scope only for foreground windows', () => {
    setup('/tenant/users?tid=t1');
    expect(mocks.beginScope).toHaveBeenCalledWith('t1');
    expect(mocks.clearCache).not.toHaveBeenCalled();
  });

  it('skips the tenant scope for background windows', () => {
    setup('/tenant/users?tid=t1', { foreground: false });
    expect(mocks.beginScope).not.toHaveBeenCalled();
  });

  it('purges tenant-scoped caches when the scope actually changes', () => {
    mocks.beginScope.mockReturnValue({ changed: true, release: () => undefined });
    setup('/tenant/users?tid=t2');
    expect(mocks.beginScope).toHaveBeenCalledWith('t2');
    expect(mocks.clearCache).toHaveBeenCalledTimes(1);
  });

  it('redirects to the login continuation when a password change is required', () => {
    mocks.auth.mockReturnValue({
      status: 'authenticated',
      user: { ...systemAdmin.user, passwordChangeRequired: true }
    });
    setup('/tenant/users?tid=t1');
    expect(screen.getByRole('status', { name: '当前路由' }).textContent).toBe('/login/continue');
  });

  it('opens the 更多 window from the sidebar footer and collapses', () => {
    const { container } = setup('/tenant/users?tid=t1');
    fireEvent.click(screen.getByRole('button', { name: '收起侧栏' }));
    expect(container.querySelector('.management-shell')?.className).toContain('is-collapsed');
    // “更多”按窗口语义导航：桌面宿主会打开/聚焦“更多”窗口。
    fireEvent.click(screen.getByRole('button', { name: '全部应用' }));
    expect(screen.getByRole('status', { name: '当前路由' }).textContent).toBe('/applications');
  });
});
