import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandLoading } from './BrandLoading';

describe('BrandLoading', () => {
  it('renders a calm branded page loading state', () => {
    const { container } = render(<BrandLoading />);

    expect(screen.getByRole('status', { name: '加载中' })).toBeTruthy();
    expect(container.querySelector('.brand-loading-page')).toBeTruthy();
    expect(container.querySelector('.brand-loading-logo-pulse')).toBeTruthy();
    expect(container.querySelector('.brand-loading-sheen')).toBeNull();
    expect(container.querySelectorAll('.brand-loading-logo')).toHaveLength(2);
    expect(container.querySelector('.brand-loading-bar')).toBeTruthy();
  });

  it('supports inline tip without duplicating the logo', () => {
    const { container } = render(
      <BrandLoading variant="inline" showLogo={false} tip="正在验证身份" />
    );

    expect(screen.getByRole('status', { name: '正在验证身份' })).toBeTruthy();
    expect(container.querySelector('.brand-loading-tip')?.textContent).toBe('正在验证身份');
    expect(container.querySelector('.brand-loading-inline')).toBeTruthy();
    expect(container.querySelector('.brand-loading-bar-only')).toBeTruthy();
    expect(container.querySelector('.brand-loading-logo')).toBeNull();
  });
});
