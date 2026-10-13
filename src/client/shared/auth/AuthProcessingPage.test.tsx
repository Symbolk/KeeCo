import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProcessingStatus, FeishuAccountChoice } from './AuthProcessingPage';
import { authApi } from '../api/endpoints';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

describe('Feishu explicit account choice', () => {
  it('does not register on display or on the first new-account click', async () => {
    const complete = vi
      .spyOn(authApi, 'feishuComplete')
      .mockResolvedValue({ accountId: '019f5aa0-1234-7000-8000-123456789abc' });
    const onComplete = vi.fn().mockResolvedValue(undefined);
    render(
      <FeishuAccountChoice flowToken="synthetic-flow" onComplete={onComplete} onBack={() => {}} />
    );
    expect(complete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '我没有账号，注册新账号' }));
    expect(complete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认注册新账号' }));
    await waitFor(() =>
      expect(complete).toHaveBeenCalledWith({
        action: 'register',
        flowToken: 'synthetic-flow',
        confirm: true
      })
    );
    expect(onComplete).toHaveBeenCalledOnce();
  });
});
