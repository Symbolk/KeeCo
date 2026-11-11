import { App as AntApp, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupI18n } from '@keeco/shared/i18n';
import { ShellSettings } from '@keeco/components/advanced/ShellSettings';

describe('ShellSettings', () => {
  beforeEach(async () => {
    await setupI18n('zh-CN').changeLanguage('zh-CN');

    const getComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => getComputedStyle(element));

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens a confirmation dialog before logging out', async () => {
    const onLogout = vi.fn();

    render(
      <ConfigProvider>
        <AntApp>
          <ShellSettings
            appScope="Center Console"
            language="zh-CN"
            themeMode="light"
            tenantLabel="平台管理员"
            onLanguageChange={vi.fn()}
            onThemeChange={vi.fn()}
            onLogout={onLogout}
          />
        </AntApp>
      </ConfigProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: '网站设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('确定退出当前账号吗？')).toBeTruthy();
    expect(onLogout).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: /退\s*出/ }));

    await waitFor(() => expect(onLogout).toHaveBeenCalledTimes(1));
  });
});
