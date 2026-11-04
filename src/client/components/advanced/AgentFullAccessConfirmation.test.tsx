import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentFullAccessConfirmation } from './AgentFullAccessConfirmation';

afterEach(cleanup);

it('requires acknowledgement before confirming and keeps cancellation independent', () => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<AgentFullAccessConfirmation onCancel={onCancel} onConfirm={onConfirm} />);
  expect(
    screen.getByText(/仍受企业策略、资源权限和沙箱限制；必须逐次确认的操作仍会询问/)
  ).toBeTruthy();
  const confirm = screen.getByRole('button', { name: '启用完全访问' });
  fireEvent.click(confirm);
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(onCancel).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(confirm);
  expect(onConfirm).toHaveBeenCalledOnce();
  expect(confirm.classList.contains('ant-btn-variant-solid')).toBe(true);
  expect(confirm.classList.contains('ant-btn-dangerous')).toBe(true);
});
