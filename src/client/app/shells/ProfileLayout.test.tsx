import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ProfileLayout from './ProfileLayout';

vi.mock('@tlaic/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      user: { roles: ['tenant_admin', 'system_admin'] }
    })
  };
});

afterEach(cleanup);

describe('ProfileLayout', () => {
  it('renders personal center outside the user layout with permission-aware navigation', () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <Routes>
          <Route element={<ProfileLayout />}>
            <Route path="/profile" element={<div>个人中心内容</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('个人中心内容')).toBeTruthy();
    expect(screen.getByRole('banner')).toBeTruthy();
    const navigation = screen.getByRole('navigation', { name: '网站功能导航' });
    expect(within(navigation).getByRole('link', { name: '用户主页' })).toBeTruthy();
    expect(within(navigation).getByRole('link', { name: '租户控制台' })).toBeTruthy();
    expect(within(navigation).getByRole('link', { name: '平台管理' })).toBeTruthy();
    expect(within(navigation).getByRole('link', { name: '文档中心' })).toBeTruthy();
  });
});
