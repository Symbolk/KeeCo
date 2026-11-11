import { readStyles } from '@keeco/shared/test/readStyles';
import path from 'node:path';
import { App, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { overlayWidth } from '@keeco/components/basic/Overlays';
import { LoginDialog } from '@keeco/components/advanced/auth/LoginDialog';

vi.mock('@keeco/components/advanced/auth/LoginPage', () => ({
  LoginPage: ({ variant }: { variant?: string }) => (
    <div className="tm-login-screen tm-login-screen--dialog" data-variant={variant}>
      登录表单
    </div>
  )
}));

function renderDialog(onClose = () => undefined) {
  return render(
    <ConfigProvider>
      <App>
        <LoginDialog open onClose={onClose} appearance="light" />
      </App>
    </ConfigProvider>
  );
}

describe('LoginDialog', () => {
  afterEach(() => {
    cleanup();
  });

  it('uses the responsive overlay width contract', () => {
    renderDialog();

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toContain('tm-login-dialog');
    expect(dialog.style.width).toBe(overlayWidth('compact'));
    expect(dialog.className).toContain('keeco-overlay-modal');
  });

  it('renders the themed dialog login surface', () => {
    renderDialog();

    const surface = screen.getByText('登录表单');
    expect(surface.className).toContain('tm-login-screen--dialog');
    expect(surface.getAttribute('data-variant')).toBe('dialog');
  });

  it('keeps the close control outside the scrollable login body', () => {
    const onClose = vi.fn();
    renderDialog(onClose);

    const closeButton = screen.getByRole('button', { name: /close|关闭/i });
    expect(closeButton.closest('.ant-modal-body')).toBeNull();
    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('caps form width and lets short viewports scroll inside the current modal container', () => {
    const css = readStyles(path.join(__dirname, 'LoginPage.css'));
    const overlay = readStyles(path.join(__dirname, '../../basic/Overlays.css'));
    expect(overlay).toMatch(/max-height:\s*calc\(100dvh/);
    expect(overlay).toMatch(/\.ant-modal-body[^}]*overflow:\s*auto/s);
    expect(css).not.toMatch(/max-width:\s*min\(30rem/);
  });

  it('binds dialog accents to the live console theme tokens', () => {
    const css = readStyles(path.join(__dirname, 'LoginPage.css'));
    const dialogBlock = css.slice(css.indexOf('.tm-login-screen.tm-login-screen--dialog'));

    expect(dialogBlock).toContain('--tm-login-primary: var(--keeco-color-primary');
    expect(dialogBlock).toContain('--app-primary: var(--keeco-color-primary');
    expect(dialogBlock).not.toContain('width: 24rem');
  });
});
