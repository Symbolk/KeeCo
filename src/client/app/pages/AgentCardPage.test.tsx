import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import AgentCardPage from './AgentCardPage';

const { invoke, login, identity } = vi.hoisted(() => ({
  invoke: vi.fn(),
  login: vi.fn(),
  identity: { status: 'authenticated', user: { id: 'recipient' } }
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => identity }));
vi.mock('@keeco/shared/auth/authChallengeContext', () => ({
  useAuthChallenge: () => ({ requestLogin: login })
}));
vi.mock('@keeco/shared/scan/agentCard', () => ({
  loadAgentCard: async () => ({
    name: '资料助手',
    description: '整理资料',
    origin: window.location.origin
  }),
  invokeAgentCard: invoke
}));
const agent = '019f5aa0-1234-7000-8000-123456789abd';
function mount() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/agent-cards/' + agent]}>
        <Routes>
          <Route path="/agent-cards/:agentId" element={<AgentCardPage />} />
          <Route path="/session/:sessionId" element={<p>已进入会话</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}
beforeEach(() => {
  identity.status = 'authenticated';
  invoke.mockReset();
  login.mockReset();
});
it('does not send on preview or login', async () => {
  identity.status = 'guest';
  mount();
  await screen.findByText('资料助手');
  fireEvent.click(screen.getByRole('button', { name: '登录 KeeCo 继续' }));
  expect(login).toHaveBeenCalledWith('manual');
  expect(invoke).not.toHaveBeenCalled();
});
it('keeps a denied turn retryable and navigates only to the server-returned Session', async () => {
  invoke
    .mockRejectedValueOnce(new Error('403'))
    .mockResolvedValueOnce('019f5aa0-1234-7000-8000-123456789abc');
  mount();
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: '请整理资料' } });
  fireEvent.click(screen.getByText('发送并打开会话'));
  await screen.findByText('当前账号没有调用权限，请联系发布者授权。');
  fireEvent.click(screen.getByText('发送并打开会话'));
  await screen.findByText('已进入会话');
  expect(invoke.mock.calls[0]).toEqual([agent, '请整理资料', expect.any(String)]);
  expect(invoke.mock.calls[1]).toEqual(invoke.mock.calls[0]);
});
