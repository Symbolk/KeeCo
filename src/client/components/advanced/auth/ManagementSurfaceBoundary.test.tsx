import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@keeco/shared/auth/AuthContext';
import { hasManagementSurface } from '@keeco/shared/auth/managementSurface';
import { ManagementSurfaceBoundary } from '@keeco/components/advanced/auth/ManagementSurfaceBoundary';

const { requestLogin } = vi.hoisted(() => ({ requestLogin: vi.fn() }));
vi.mock('@keeco/shared/auth/authChallengeContext', () => ({
  useAuthChallenge: () => ({ requestLogin })
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('product surface boundary', () => {
  it('allows the verified local administrator in a browser but not a native host', () => {
    const local = {
      kind: 'local-owner' as const,
      productSurface: 'application' as const,
      managementAvailable: true
    };
    expect(hasManagementSurface(local, false)).toBe(true);
    expect(hasManagementSurface(local, true)).toBe(false);
    expect(hasManagementSurface({ ...local, managementAvailable: false }, false)).toBe(false);
    expect(hasManagementSurface({ ...local, kind: 'account' }, false)).toBe(false);
  });
  it('opens shared login without mounting management and lets a cancelled login retry', () => {
    const value = { status: 'unauthenticated', user: null } as AuthContextValue;
    render(
      <AuthContext.Provider value={value}>
        <ManagementSurfaceBoundary>
          <div>管理内容</div>
        </ManagementSurfaceBoundary>
      </AuthContext.Provider>
    );
    expect(requestLogin).toHaveBeenCalledWith('manual');
    expect(screen.queryByText('管理内容')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '登录' }));
    expect(requestLogin).toHaveBeenCalledTimes(2);
  });
  it('requires an explicit Web capability and refuses a desktop host', () => {
    expect(hasManagementSurface(null, false)).toBe(false);
    expect(hasManagementSurface({}, false)).toBe(false);
    expect(hasManagementSurface({ productSurface: 'application' }, false)).toBe(false);
    expect(hasManagementSurface({ productSurface: 'web' }, true)).toBe(false);
    expect(hasManagementSurface({ productSurface: 'web' }, false)).toBe(true);
  });

  it.each([
    ['Android tablet', 'Linux', 'Mozilla/5.0 (Linux; Android 14)', 5, false],
    ['iPhone', 'iPhone', 'Mozilla/5.0 (iPhone)', 5, false],
    ['iPad in desktop mode', 'MacIntel', 'Mozilla/5.0 (Macintosh)', 5, false],
    ['touchscreen PC', 'Win32', 'Mozilla/5.0 (Windows NT 10.0)', 10, true]
  ] as const)(
    'recognizes %s independently of window width',
    (_, platform, userAgent, maxTouchPoints, expected) => {
      vi.stubGlobal('navigator', { platform, userAgent, maxTouchPoints });
      try {
        expect(hasManagementSurface({ productSurface: 'web' }, false)).toBe(expected);
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it('refuses a Web credential inside a native mobile carrier', () => {
    vi.stubGlobal('__keecoNativeBridge', { request: () => undefined });
    try {
      expect(hasManagementSurface({ productSurface: 'web' })).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(['application', undefined] as const)(
    'does not mount management content for %s even with admin roles',
    (productSurface) => {
      let mounts = 0;
      function Content() {
        mounts++;
        return <div>管理内容</div>;
      }
      const value = {
        status: 'authenticated',
        user: { productSurface, roles: ['system_admin'] }
      } as AuthContextValue;
      render(
        <AuthContext.Provider value={value}>
          <ManagementSurfaceBoundary>
            <Content />
          </ManagementSurfaceBoundary>
        </AuthContext.Provider>
      );
      expect(mounts).toBe(0);
      expect(screen.queryByText('管理内容')).toBeNull();
      expect(screen.getByRole('heading', { name: '当前入口不可用。' })).toBeTruthy();
      expect(screen.getByRole('link', { name: '返回首页' }).getAttribute('href')).toBe('/');
    }
  );

  it('mounts Web content without granting any resource permission', () => {
    const value = {
      status: 'authenticated',
      user: { productSurface: 'web', roles: [] }
    } as unknown as AuthContextValue;
    render(
      <AuthContext.Provider value={value}>
        <ManagementSurfaceBoundary>
          <div>后续权限检查</div>
        </ManagementSurfaceBoundary>
      </AuthContext.Provider>
    );
    expect(screen.getByText('后续权限检查')).toBeTruthy();
  });
});
