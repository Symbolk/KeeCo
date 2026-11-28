import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BrandLoading } from './BrandLoading';

describe('BrandLoading', () => {
  it('renders the shared breathing logo with a labelled page loading state', () => {
    const { container } = render(<BrandLoading />);

    expect(screen.getByRole('status', { name: '加载中' })).toBeTruthy();
    expect(container.querySelector('.brand-loading-page')).toBeTruthy();
    expect(container.querySelector('.loading-logo-mark')).toBeTruthy();
    expect(container.querySelectorAll('.loading-logo')).toHaveLength(1);
  });

  it('uses a compact mark alongside the inline loading label', () => {
    const { container } = render(
      <BrandLoading variant="inline" showLogo={false} tip="正在验证身份" />
    );

    expect(screen.getByRole('status', { name: '正在验证身份' })).toBeTruthy();
    expect(container.querySelector('.brand-loading-tip')?.textContent).toBe('正在验证身份');
    expect(container.querySelector('.brand-loading-inline')).toBeTruthy();
    expect(container.querySelector('.brand-loading-compact')).toBeTruthy();
    expect(container.querySelector('.loading-logo')?.getAttribute('aria-hidden')).toBe('true');
  });
});
