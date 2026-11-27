// @vitest-environment-options {"url":"https://company.example/"}
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api/errors';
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
it('explains deployment absence instead of a permission failure on 503 identity_unavailable', async () => {
  mocks.request.mockRejectedValue(
    new ApiError(503, 'unavailable', {
      error: { code: 'identity_unavailable', message: 'no database' }
    })
  );
  render(<EnterpriseInviteDialog open onCancel={vi.fn()} />);
  await screen.findByText('当前部署不支持成员邀请，请在企业 Web 部署操作。');
  expect(screen.queryByText('邀请未能生成，请确认企业管理权限后重试。')).toBeNull();
  expect(screen.queryByTestId('invite-qr')).toBeNull();
});
it('keeps the permission message for ordinary 403 failures', async () => {
  mocks.request.mockRejectedValue(
    new ApiError(403, 'forbidden', { error: { code: 'forbidden', message: 'denied' } })
  );
  render(<EnterpriseInviteDialog open onCancel={vi.fn()} />);
  await screen.findByText('邀请未能生成，请确认企业管理权限后重试。');
  expect(screen.queryByText('当前部署不支持成员邀请，请在企业 Web 部署操作。')).toBeNull();
});

it('pauses the countdown timer when document is hidden and syncs on visibilitychange', async () => {
  let visibility: DocumentVisibilityState = 'hidden';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility
  });
  const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
  const baseTime = new Date('2030-01-01T00:00:00Z').getTime();
  let fakeNow = baseTime;
  vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
  mocks.request.mockResolvedValue({
    ...invitation,
    expiresAt: new Date(baseTime + 2000).toISOString()
  });
  render(<EnterpriseInviteDialog open onCancel={vi.fn()} />);
  await screen.findByTestId('invite-qr');
  expect(setIntervalSpy.mock.calls.filter((call) => call[1] === 1000)).toHaveLength(0);

  visibility = 'visible';
  fakeNow = baseTime + 5000;
  document.dispatchEvent(new Event('visibilitychange'));
  await screen.findByText('邀请已过期');
  setIntervalSpy.mockRestore();
});
