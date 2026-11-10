import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from './AuthContext';
import { hasManagementSurface, ManagementSurfaceBoundary } from './productSurface';

afterEach(cleanup);

describe('product surface boundary', () => {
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
