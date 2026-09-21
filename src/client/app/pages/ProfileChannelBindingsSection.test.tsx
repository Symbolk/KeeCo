import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProfileChannelBindingsSection from './ProfileChannelBindingsSection';

const hooksMock = vi.hoisted(() => ({
  useMyExternalIdentities: vi.fn(),
  useIssueChannelBinding: vi.fn(),
  useUnbindMyExternalIdentity: vi.fn()
}));

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    useMyExternalIdentities: hooksMock.useMyExternalIdentities,
    useIssueChannelBinding: hooksMock.useIssueChannelBinding,
    useUnbindMyExternalIdentity: hooksMock.useUnbindMyExternalIdentity
  };
});

function renderSection() {
  return render(
    <AntdApp>
      <ProfileChannelBindingsSection />
    </AntdApp>
  );
}

describe('ProfileChannelBindingsSection', () => {
  const mutate = vi.fn();

  beforeEach(() => {
    mutate.mockReset();
    hooksMock.useMyExternalIdentities.mockReturnValue({
      data: {
        items: [
          {
            id: '1',
            provider: 'wechat',
            openId: 'o-user',
            displayNameSnapshot: '微信用户',
            boundAt: '2026-08-01T10:00:00Z'
          },
          {
            id: '2',
            provider: 'feishu',
            openId: 'ou-feishu',
            displayNameSnapshot: '飞书用户',
            boundAt: '2026-08-02T10:00:00Z'
          }
        ]
      },
      isLoading: false
    });
    hooksMock.useIssueChannelBinding.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      data: undefined as undefined | { provider: string; code: string; expiresInSeconds: number }
    });
    hooksMock.useUnbindMyExternalIdentity.mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
      variables: undefined
    });
  });

  afterEach(cleanup);

  it('lists only channel bindings and hides enterprise login providers', async () => {
    renderSection();
    expect(await screen.findByText('微信用户')).not.toBeNull();
    expect(screen.queryByText('飞书用户')).toBeNull();
    expect(await screen.findByText(/解\s*绑/)).not.toBeNull();
  });

  it('issues a binding code and shows the channel instruction', async () => {
    hooksMock.useIssueChannelBinding.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      data: { provider: 'wechat', code: 'a1b2c3', expiresInSeconds: 600 }
    });
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: '生成绑定码' }));
    expect(mutate).toHaveBeenCalledWith('wechat');
    await waitFor(() => {
      expect(screen.getByText('a1b2c3')).not.toBeNull();
      expect(screen.getByText('在微信公众号会话中回复：绑定 a1b2c3')).not.toBeNull();
    });
  });

  it('switches the provider before issuing', async () => {
    hooksMock.useIssueChannelBinding.mockReturnValue({
      mutate,
      reset: vi.fn(),
      isPending: false,
      data: { provider: 'telegram', code: 'ff9988', expiresInSeconds: 600 }
    });
    renderSection();
    fireEvent.click(screen.getByRole('radio', { name: 'Telegram' }));
    fireEvent.click(screen.getByRole('button', { name: '生成绑定码' }));
    expect(mutate).toHaveBeenCalledWith('telegram');
    await waitFor(() => {
      expect(screen.getByText('在 Telegram 中向机器人发送：/start ff9988')).not.toBeNull();
    });
  });
});
