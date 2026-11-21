import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RepositoryAuthorization } from './RepositoryAuthorization';
const state = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('@keeco/shared/api', () => ({ apiGet: state.get, apiCommand: state.command }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(cleanup);
it('shows unavailable web authorization without requesting an app secret, password or token', async () => {
  state.get.mockResolvedValue({ available: false, phase: 'idle' });
  render(<RepositoryAuthorization provider="github" onConnected={vi.fn()} />);
  await screen.findByText('此服务的网页授权尚未启用。');
  expect(screen.queryByRole('button', { name: '连接 GitHub' })).toBeNull();
  state.get.mockResolvedValue({ available: true, phase: 'idle' });
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByRole('button', { name: '连接 GitHub' })).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(state.command).not.toHaveBeenCalled();
});
it('opens only the official consent URL, cancels the pending flow and allows another attempt', async () => {
  let phase = 'idle';
  const authorizeUrl = 'https://gitee.com/oauth/authorize?state=fixture';
  state.get.mockImplementation(async () => ({ available: true, phase, authorizeUrl }));
  state.command.mockImplementation(async (_path, body) => {
    phase = body.action === 'start' ? 'pending' : 'idle';
    return { authorizeUrl };
  });
  render(<RepositoryAuthorization provider="gitee" onConnected={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '连接 Gitee' }));
  await screen.findByRole('link', { name: '打开 Gitee 授权' });
  fireEvent.click(screen.getByRole('button', { name: '取消授权' }));
  await screen.findByRole('button', { name: '连接 Gitee' });
  expect(state.command).toHaveBeenCalledWith('/api/v1/connectors/gitee/authorization', {
    action: 'cancel',
    attemptId: undefined
  });
});
it('refuses a provider URL on another origin', async () => {
  state.get.mockResolvedValue({ available: true, phase: 'idle' });
  state.command.mockResolvedValue({ authorizeUrl: 'https://evil.example/oauth/authorize' });
  render(<RepositoryAuthorization provider="github" onConnected={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '连接 GitHub' }));
  await screen.findByText('授权地址无效，请重试。');
  expect(vi.mocked(window.open).mock.calls.every(([url]) => url === 'about:blank')).toBe(true);
});
it('does not finish an existing attempt for a different connection target', async () => {
  state.get.mockResolvedValue({ available: true, phase: 'ready', connectionId: 'different' });
  render(<RepositoryAuthorization provider="github" connectionId="target" onConnected={vi.fn()} />);
  await screen.findByRole('button', { name: '重新授权 GitHub' });
  expect(state.command).not.toHaveBeenCalled();
});
it('cancels abandoned browser consent when the entry unmounts', async () => {
  state.get.mockResolvedValue({
    available: true,
    phase: 'pending',
    authorizeUrl: 'https://github.com/login/oauth/authorize?state=fixture'
  });
  state.command.mockResolvedValue({ cancelled: true });
  const view = render(<RepositoryAuthorization provider="github" onConnected={vi.fn()} />);
  await screen.findByRole('button', { name: '取消授权' });
  view.unmount();
  await waitFor(() =>
    expect(state.command).toHaveBeenCalledWith('/api/v1/connectors/github/authorization', {
      action: 'cancel',
      attemptId: undefined
    })
  );
});
