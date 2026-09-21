import { readFileSync } from 'node:fs';
import path from 'node:path';
import { App, ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginDialog } from './LoginDialog';

vi.mock('./LoginPage', () => ({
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
    expect(dialog.style.width).toBe('96vw');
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
    const css = readFileSync(path.join(__dirname, 'LoginPage.css'), 'utf8');
    const dialogStyles = css.slice(css.indexOf('.tm-login-dialog.ant-modal'));

    expect(dialogStyles).toMatch(/max-width:\s*min\(30rem,\s*calc\(100vw - 2rem\)\)/);
    expect(dialogStyles).toMatch(
      /\.tm-login-dialog \.ant-modal-container\s*\{[^}]*max-height:\s*calc\(100dvh - 2rem\)/s
    );
    expect(dialogStyles).toMatch(/\.tm-login-dialog \.ant-modal-body\s*\{[^}]*overflow-y:\s*auto/s);
    expect(dialogStyles).not.toContain('.ant-modal-content');
  });

  it('binds dialog accents to the live console theme tokens', () => {
    const css = readFileSync(path.join(__dirname, 'LoginPage.css'), 'utf8');
    const dialogBlock = css.slice(css.indexOf('.tm-login-screen.tm-login-screen--dialog'));

    expect(dialogBlock).toContain('--tm-login-primary: var(--tlaic-color-primary');
    expect(dialogBlock).toContain('--app-primary: var(--tlaic-color-primary');
    expect(dialogBlock).not.toContain('width: 24rem');
  });
});
