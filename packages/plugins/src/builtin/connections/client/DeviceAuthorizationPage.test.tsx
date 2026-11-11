import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { DeviceAuthorizationCode } from './DeviceAuthorizationCode';
import DeviceAuthorizationPage from './DeviceAuthorizationPage';
import { ApiError } from '@keeco/shared/api/errors';
const mocks = vi.hoisted(() => ({ request: vi.fn(), login: vi.fn(), status: 'authenticated' }));
vi.mock('@keeco/shared/api/client', () => ({ apiRequest: mocks.request }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ status: mocks.status }) }));
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return { ...actual, useAuthChallenge: () => ({ requestLogin: mocks.login }) };
});

const mount = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DeviceAuthorizationPage />
    </QueryClientProvider>
  );
beforeEach(() => {
  window.history.replaceState(null, '', '/device/authorize');
  mocks.request.mockReset();
  mocks.login.mockReset();
  mocks.status = 'authenticated';
});

it('requires explicit enterprise acceptance, preserves pending membership, then explicitly authorizes the phone', async () => {
  window.history.replaceState(
    null,
    '',
    '/device/authorize#enterprise=ABCD-EFGH-JKMN&code=ABCD-1234-EFGH-5678'
  );
  mocks.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/resolve')) return { organizationName: '示例企业' };
    if (path.endsWith('/redeem')) return { status: 'invited' };
    return {
      accountId: 'same-account',
      displayName: '我的账号',
      deviceName: '我的手机',
      expiresAt: '2030-01-01T00:00:00Z'
    };
  });
  mount();
  await screen.findByText('示例企业');
  expect(window.location.hash).toBe('');
  expect(mocks.request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '确认加入企业' }));
  await screen.findByText(/加入申请已提交，等待企业审核/);
  expect(mocks.request).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '核验设备' }));
  await screen.findByText('我的手机');
  fireEvent.click(screen.getByRole('button', { name: '确认授权此设备' }));
  await screen.findByRole('heading', { name: '授权已完成' });
  expect(mocks.request).toHaveBeenLastCalledWith('/api/v1/account/device-authorization/approve', {
    method: 'POST',
    body: { code: 'ABCD1234EFGH5678', confirmAccountId: 'same-account' }
  });
});

it('supports sixteen accessible positions, full-code paste, uppercase and keyboard deletion', () => {
  function Form() {
    const [code, setCode] = useState('');
    return <DeviceAuthorizationCode value={code} onChange={setCode} />;
  }
  render(<Form />);
  const inputs = screen.getAllByRole('textbox') as HTMLInputElement[];
  expect(inputs).toHaveLength(16);
  fireEvent.paste(inputs[0]!, { clipboardData: { getData: () => 'abcd-1234-efgh-5678' } });
  expect(inputs.map((input) => input.value).join('')).toBe('ABCD1234EFGH5678');
  fireEvent.change(inputs[15]!, { target: { value: '' } });
  fireEvent.keyDown(inputs[15]!, { key: 'Backspace' });
  expect(inputs[14]!.value).toBe('');
  expect(document.activeElement).toBe(inputs[14]);
  fireEvent.keyDown(inputs[14]!, { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(inputs[13]);
});

it('requires account inspection and explicit confirmation before granting a device', async () => {
  mocks.request.mockResolvedValue({
    accountId: 'verified-account',
    displayName: '测试账号',
    deviceName: 'KeeCo 桌面应用',
    expiresAt: '2030-01-01T00:00:00Z'
  });
  mount();
  expect(screen.queryByRole('button', { name: '确认授权此设备' })).toBeNull();
  fireEvent.paste(screen.getByLabelText('授权码第 1 位'), {
    clipboardData: { getData: () => 'ABCD-1234-EFGH-5678' }
  });
  fireEvent.click(screen.getByRole('button', { name: '核验设备' }));
  expect(await screen.findByText('测试账号')).toBeTruthy();
  expect(mocks.request).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '确认授权此设备' }));
  await waitFor(() =>
    expect(mocks.request).toHaveBeenLastCalledWith('/api/v1/account/device-authorization/approve', {
      method: 'POST',
      body: { code: 'ABCD1234EFGH5678', confirmAccountId: 'verified-account' }
    })
  );
  expect(await screen.findByRole('heading', { name: '授权已完成' })).toBeTruthy();
});

it('prompts guests to sign in and does not send a grant request', () => {
  mocks.status = 'guest';
  mount();
  fireEvent.click(screen.getByRole('button', { name: '登录 KeeCo 继续' }));
  expect(mocks.login).toHaveBeenCalledWith('manual');
  expect(mocks.request).not.toHaveBeenCalled();
});

it.each([
  [409, '登录账号已变化，请重新核验设备。'],
  [409, '授权码不存在、已使用或已过期，请在应用中重新发起。'],
  [401, '请先登录 KeeCo。']
])('requires fresh inspection after approval fails with %s: %s', async (status, message) => {
  const preview = {
    accountId: 'first-account',
    displayName: '原账号',
    deviceName: '本机',
    expiresAt: '2030-01-01T00:00:00Z'
  };
  mocks.request
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce(new ApiError(status, message))
    .mockResolvedValueOnce({
      ...preview,
      accountId: 'second-account',
      displayName: '重新核验的账号'
    })
    .mockResolvedValueOnce({
      ...preview,
      accountId: 'second-account',
      displayName: '重新核验的账号'
    });
  mount();
  fireEvent.paste(screen.getByLabelText('授权码第 1 位'), {
    clipboardData: { getData: () => 'ABCD-1234-EFGH-5678' }
  });
  fireEvent.click(screen.getByRole('button', { name: '核验设备' }));
  fireEvent.click(await screen.findByRole('button', { name: '确认授权此设备' }));
  expect(await screen.findByText(message)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '确认授权此设备' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '授权已完成' })).toBeNull();
  expect(mocks.request).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '核验设备' }));
  expect(await screen.findByText('重新核验的账号')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '确认授权此设备' }));
  await screen.findByRole('heading', { name: '授权已完成' });
  expect(mocks.request).toHaveBeenLastCalledWith('/api/v1/account/device-authorization/approve', {
    method: 'POST',
    body: { code: 'ABCD1234EFGH5678', confirmAccountId: 'second-account' }
  });
});

it('clears an invalid-code error when the user corrects the code without auto-submitting', async () => {
  mocks.request.mockRejectedValueOnce(new ApiError(409, '授权码无效，请重新输入。'));
  mount();
  fireEvent.paste(screen.getByLabelText('授权码第 1 位'), {
    clipboardData: { getData: () => 'ABCD-1234-EFGH-5678' }
  });
  fireEvent.click(screen.getByRole('button', { name: '核验设备' }));
  await screen.findByText('授权码无效，请重新输入。');
  fireEvent.change(screen.getByLabelText('授权码第 1 位'), { target: { value: 'Z' } });
  expect(screen.queryByText('授权码无效，请重新输入。')).toBeNull();
  expect(mocks.request).toHaveBeenCalledTimes(1);
});
