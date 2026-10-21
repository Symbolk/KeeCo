import { render, screen, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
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
      expect(screen.getByRole('link', { name: '返回首页' }).getAttribute('href')).toBe(
        '/'
      );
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
