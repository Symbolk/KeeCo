import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PersonalSpaceEntry } from './PersonalSpaceEntry';
import { ApiError } from '../api/errors';
import { BEFORE_WORK_CONTEXT_CHANGE } from './workContextNavigation';
const api = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn(), enter: vi.fn() }));
vi.mock('../api', async () => ({
  apiGet: api.get,
  apiCommand: api.command,
  ApiError: (await import('../api/errors')).ApiError
}));
vi.mock('./workContextNavigation', async (original) => ({
  ...(await original<typeof import('./workContextNavigation')>()),
  enterPersonalWorkspace: api.enter
}));
beforeEach(() => {
  api.get.mockRejectedValue(
    new ApiError(401, 'Independent account required', { code: 'account_authentication_required' })
  );
  api.command.mockResolvedValue({ contextId: 'personal' });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
async function openCreate() {
  render(<PersonalSpaceEntry />);
  fireEvent.click(screen.getByRole('button', { name: '设置个人空间' }));
  await screen.findByLabelText('当前组织账号密码');
  fireEvent.change(screen.getByLabelText('当前组织账号密码'), {
    target: { value: 'managed-password' }
  });
  fireEvent.change(screen.getByLabelText('个人账号密码'), {
    target: { value: 'personal-password' }
  });
  fireEvent.change(screen.getByLabelText('确认个人账号密码'), {
    target: { value: 'personal-password' }
  });
}
it('creates a personal space only on explicit submission and bootstraps the new context', async () => {
  await openCreate();
  expect(api.command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '创建并进入' }));
  await waitFor(() => expect(api.enter).toHaveBeenCalledOnce());
  expect(api.command).toHaveBeenCalledWith(
    '/api/v1/account/personal-space',
    {
      currentPassword: 'managed-password',
      password: 'personal-password'
    },
    { tolerate401: true }
  );
});
it('does not change the cookie when a composer cannot save or is uploading', async () => {
  const block = (event: Event) => event.preventDefault();
  window.addEventListener(BEFORE_WORK_CONTEXT_CHANGE, block);
  try {
    await openCreate();
    fireEvent.click(screen.getByRole('button', { name: '创建并进入' }));
    await screen.findByRole('alert');
    expect(api.command).not.toHaveBeenCalled();
    expect((screen.getByLabelText('个人账号密码') as HTMLInputElement).value).toBe(
      'personal-password'
    );
  } finally {
    window.removeEventListener(BEFORE_WORK_CONTEXT_CHANGE, block);
  }
});
it('offers independent-password entry when enrollment reports an existing personal space', async () => {
  api.command.mockRejectedValueOnce(
    new ApiError(409, 'Already exists', { code: 'personal_space_exists' })
  );
  await openCreate();
  fireEvent.click(screen.getByRole('button', { name: '创建并进入' }));
  await screen.findByText('你已有个人空间，请使用个人账号密码进入。');
  expect((screen.getByLabelText('个人账号密码') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('个人账号密码'), {
    target: { value: 'existing-personal-password' }
  });
  fireEvent.click(await screen.findByRole('button', { name: /进入个人空间/ }));
  await waitFor(() => expect(api.enter).toHaveBeenCalledOnce());
  expect(api.command).toHaveBeenLastCalledWith(
    '/api/v1/account/personal-space/enter',
    { password: 'existing-personal-password' },
    { tolerate401: true }
  );
});
it('does not treat server failure as managed authentication or allow submission', async () => {
  api.get.mockRejectedValue(new ApiError(503, 'Unavailable'));
  render(<PersonalSpaceEntry />);
  fireEvent.click(screen.getByRole('button', { name: '设置个人空间' }));
  await screen.findByRole('alert');
  expect((screen.getByRole('button', { name: '创建并进入' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(api.command).not.toHaveBeenCalled();
});
it('enters an existing personal space with account authentication without asking for passwords again', async () => {
  api.get
    .mockResolvedValueOnce({ accountId: 'account' })
    .mockResolvedValueOnce({ contexts: [{ kind: 'personal', state: 'active' }] });
  render(<PersonalSpaceEntry />);
  fireEvent.click(screen.getByRole('button', { name: '设置个人空间' }));
  const button = await screen.findByRole('button', { name: /进入个人空间/ });
  await act(async () => fireEvent.click(button));
  expect(api.command).toHaveBeenCalledWith(
    '/api/v1/account/personal-space/enter',
    {},
    { tolerate401: true }
  );
  expect(api.enter).toHaveBeenCalledOnce();
});
