import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductSurfaceNavigation } from './ProductSurfaceNavigation';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProductSurfaceNavigation', () => {
  it('lays out the shared site functions as direct links', () => {
    render(<ProductSurfaceNavigation current="profile" locale="zh-CN" />);

    const navigation = screen.getByRole('navigation', { name: '网站功能导航' });
    expect(within(navigation).getByRole('link', { name: '桌面' }).getAttribute('href')).toBe('/');
    expect(within(navigation).getByRole('link', { name: '个人中心' }).getAttribute('href')).toBe(
      '/profile'
    );
    expect(within(navigation).getByRole('link', { name: '控制台' }).getAttribute('href')).toBe(
      '/console'
    );
    expect(within(navigation).getByRole('link', { name: '平台管理' }).getAttribute('href')).toBe(
      '/platform'
    );
    expect(within(navigation).getByRole('link', { name: '文档中心' }).getAttribute('href')).toBe(
      '/docs/'
    );
    expect(within(navigation).getByRole('link', { name: '系统设置' }).getAttribute('href')).toBe(
      '/settings?section=appearance'
    );
    expect(
      within(navigation).getByRole('link', { name: '个人中心' }).getAttribute('aria-current')
    ).toBe('page');
  });

  it('omits management links the current user cannot access', () => {
    render(
      <ProductSurfaceNavigation
        current="app"
        locale="en-US"
        showAdmin={false}
        showPlatform={false}
      />
    );

    const navigation = screen.getByRole('navigation', { name: 'Website navigation' });
    expect(within(navigation).queryByRole('link', { name: 'Console' })).toBeNull();
    expect(within(navigation).queryByRole('link', { name: 'Platform' })).toBeNull();
    expect(within(navigation).getByRole('link', { name: 'Documentation' })).toBeTruthy();
  });
});

it('omits management links in desktop site navigation even when both scopes are visible', () => {
  vi.stubGlobal('keecoHost', { version: 1, getStatus: vi.fn(), onStatus: vi.fn() });
  render(<ProductSurfaceNavigation current="profile" locale="zh-CN" showAdmin showPlatform />);
  expect(screen.queryByRole('link', { name: '控制台' })).toBeNull();
  expect(screen.queryByRole('link', { name: '平台管理' })).toBeNull();
  expect(screen.getByRole('link', { name: '个人中心' })).toBeTruthy();
});
