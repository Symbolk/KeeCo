import { App } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi, ApiError } from '@keeco/shared/api/index';
import { LoginPage } from '@keeco/components/advanced/auth/LoginPage';

vi.mock('@keeco/shared/auth/useCurrentUser', () => ({
  useAuth: () => ({ login: vi.fn() })
}));

function mount(variant: 'page' | 'dialog' = 'dialog') {
  return render(
    <MemoryRouter>
      <App>
        <LoginPage appearance="light" variant={variant} />
      </App>
    </MemoryRouter>
  );
}

describe('local session recovery', () => {
  beforeEach(() => {
    vi.spyOn(authApi, 'getAuthMode').mockResolvedValue({ mode: 'local-host' });
    vi.spyOn(authApi, 'getLoginConfig').mockRejectedValue(new Error('Local host'));
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each(['local-host', 'local-default'] as const)(
    'keeps the %s dialog out of the full-page login grid',
    async (mode) => {
      vi.mocked(authApi.getAuthMode).mockResolvedValue({ mode });
      mount();

      const recovery = await screen.findByRole('region', { name: '恢复本机会话' });
      expect(recovery.closest('.tm-local-session-recovery')).not.toBeNull();
      expect(recovery.closest('.tm-login-shell')).toBeNull();
      expect(recovery.closest('.tm-local-session-recovery--page')).toBeNull();
      expect(screen.getByRole('button', { name: '继续使用' })).toBeTruthy();
    }
  );

  it('applies the viewport layout only to the standalone recovery page', async () => {
    mount('page');

    const recovery = await screen.findByRole('region', { name: '恢复本机会话' });
    expect(recovery.closest('.tm-local-session-recovery--page')).not.toBeNull();
  });

  it('shows the public API failure and allows retry with an honest fallback', async () => {
    const restore = vi.spyOn(authApi, 'localHost').mockRejectedValueOnce(
      new ApiError(401, '本机访问会话不可用。', {
        error: { code: 'local_session_unavailable', message: '本机访问会话不可用。' }
      })
    );
    restore.mockRejectedValueOnce(new Error('Unexpected transport failure'));
    mount();

    fireEvent.click(await screen.findByRole('button', { name: '继续使用' }));
    expect((await screen.findByRole('alert')).textContent).toContain('本机访问会话不可用。');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '继续使用' }).hasAttribute('disabled')).toBe(false)
    );

    fireEvent.click(screen.getByRole('button', { name: '继续使用' }));
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain(
        '本机服务暂不可用，请重新打开 KeeCo 后重试。'
      );
    });
    expect(restore).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('本机访问会话不可用。')).toBeNull();
  });
});
