import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { SocialAuthButton, VerificationCodeButton } from './AuthControls';

it('keeps provider actions outlined and unavailable providers inert', () => {
  const login = vi.fn();
  render(
    <>
      <SocialAuthButton onClick={login}>飞书</SocialAuthButton>
      <SocialAuthButton disabled onClick={login}>
        企业微信
      </SocialAuthButton>
    </>
  );
  const button = screen.getByRole('button', { name: '飞书' });
  expect(button.classList.contains('ant-btn-variant-outlined')).toBe(true);
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('button', { name: '企业微信' }));
  expect(login).toHaveBeenCalledOnce();
});

it('keeps the code-send action outlined through loading and resend cooldown', () => {
  const send = vi.fn();
  const view = render(
    <VerificationCodeButton loading onClick={send}>
      发送中
    </VerificationCodeButton>
  );
  fireEvent.click(screen.getByRole('button', { name: /发送中/ }));
  view.rerender(
    <VerificationCodeButton disabled onClick={send}>
      60 秒后重发
    </VerificationCodeButton>
  );
  fireEvent.click(screen.getByRole('button', { name: /60 秒后重发/ }));
  expect(send).not.toHaveBeenCalled();
  view.rerender(<VerificationCodeButton onClick={send}>重新发送</VerificationCodeButton>);
  const button = screen.getByRole('button', { name: /重新发送/ });
  expect(button.classList.contains('ant-btn-variant-outlined')).toBe(true);
  fireEvent.click(button);
  expect(send).toHaveBeenCalledOnce();
});
