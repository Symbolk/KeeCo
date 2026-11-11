// @vitest-environment-options {"url":"https://company.example/"}
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { EnterpriseInviteDialog } from './EnterpriseInviteDialog';
const mocks = vi.hoisted(() => ({ request: vi.fn(), copy: vi.fn() }));
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: mocks.request }));
vi.mock('@keeco/components/basic', async (original) => ({
  ...(await original<typeof import('@keeco/components/basic')>()),
  copyTextToClipboard: mocks.copy,
  QRCode: ({ value }: { value: string }) => <div data-testid="invite-qr" data-value={value} />
}));
const invitation = { id: 'invitation', code: 'ABCD-EFGH-JKMN', expiresAt: '2030-01-01T00:00:00Z' };
beforeEach(() => {
  mocks.request.mockReset();
  mocks.copy.mockReset();
});
it('issues only when opened and shares an invitation rather than account credentials', async () => {
  mocks.request.mockResolvedValue(invitation);
  mocks.copy.mockResolvedValue(true);
  const view = render(<EnterpriseInviteDialog open={false} onCancel={vi.fn()} />);
  expect(mocks.request).not.toHaveBeenCalled();
  view.rerender(<EnterpriseInviteDialog open onCancel={vi.fn()} />);
  const qr = await screen.findByTestId('invite-qr');
  expect(qr.getAttribute('data-value')).toBe(
    'https://company.example/device/authorize#enterprise=ABCD-EFGH-JKMN'
  );
  expect(mocks.request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '复制邀请链接' }));
  await screen.findByText('已复制');
  expect(mocks.copy).toHaveBeenCalledWith(qr.getAttribute('data-value'));
});
it('keeps permission failure and retry visible without claiming success', async () => {
  mocks.request.mockRejectedValueOnce(new Error('Forbidden')).mockResolvedValueOnce(invitation);
  render(<EnterpriseInviteDialog open onCancel={vi.fn()} />);
  await screen.findByText('邀请未能生成，请确认企业管理权限后重试。');
  expect(screen.queryByTestId('invite-qr')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
  await screen.findByTestId('invite-qr');
  await waitFor(() =>
    expect(screen.queryByText('邀请未能生成，请确认企业管理权限后重试。')).toBeNull()
  );
});
it('hides expired invitations and allows a fresh invitation', async () => {
  mocks.request
    .mockResolvedValueOnce({ ...invitation, expiresAt: '2020-01-01T00:00:00Z' })
    .mockResolvedValueOnce(invitation);
  render(<EnterpriseInviteDialog open onCancel={vi.fn()} />);
  await screen.findByText('邀请已过期');
  expect(screen.queryByTestId('invite-qr')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
  await screen.findByTestId('invite-qr');
});
