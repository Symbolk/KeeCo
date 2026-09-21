import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AuthProcessingStatus } from './AuthProcessingPage';

const labels = {
  processingLabel: '正在进行统一身份认证',
  failedTitle: '统一身份认证失败',
  backLabel: '返回登录页'
};

describe('AuthProcessingStatus', () => {
  it('uses the full-page brand loading state during authentication', () => {
    const { container } = render(
      <AuthProcessingStatus error={null} onBack={() => undefined} {...labels} />
    );

    expect(screen.getByRole('status', { name: labels.processingLabel })).toBeTruthy();
    expect(container.querySelector('.brand-loading-page')).toBeTruthy();
    expect(screen.queryByText('正在完成登录')).toBeNull();
  });

  it('shows only the failure reason and the return action when authentication fails', () => {
    const onBack = vi.fn();

    render(<AuthProcessingStatus error="登录状态已失效，请重新登录" onBack={onBack} {...labels} />);

    expect(screen.getByText(labels.failedTitle)).toBeTruthy();
    expect(screen.getByText('登录状态已失效，请重新登录')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: labels.backLabel }));
    expect(onBack).toHaveBeenCalledOnce();
  });
});
