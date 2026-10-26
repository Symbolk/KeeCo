import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { CompanionGoalCloud } from './CompanionGoalCloud';
import type { SessionGoalView } from '../session/types';
const state = vi.hoisted(() => ({ receipts: [] as object[], calls: [] as object[], fail: false }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { accountId: 'account' } }) }));
vi.mock('../../shared/hooks/useAccountConnection', () => ({
  useAccountConnection: () => ({
    data: {
      mode: 'local',
      connections: [
        {
          id: 'connection',
          accountId: 'account',
          baseUrl: 'https://cloud.example.test',
          state: 'connected'
        }
      ]
    }
  })
}));
vi.mock('@keeco/shared/api/client', () => ({
  apiRequest: async (_path: string, options?: { body: object }) => {
    if (options) {
      state.calls.push(options.body);
      if (state.fail) throw Error('云端暂不可用');
      state.receipts = [
        { goalId: 'goal', connectionId: 'connection', sessionId: 'cloud-session', state: 'active' }
      ];
    }
    return { data: state.receipts };
  }
}));
beforeEach(() => {
  state.receipts = [];
  state.calls = [];
  state.fail = false;
});
function show() {
  const onMoved = vi.fn(async () => {});
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CompanionGoalCloud
        goal={{ id: 'goal', revision: 3, status: 'active' } as SessionGoalView}
        sessionId="source"
        onMoved={onMoved}
      />
    </QueryClientProvider>
  );
  return onMoved;
}
it('sends the original goal revision and displays the confirmed cloud receipt', async () => {
  const onMoved = show();
  const button = await screen.findByRole('button', { name: '迁至云端' });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button);
  expect((await screen.findByRole('link', { name: '打开云端目标' })).getAttribute('href')).toBe(
    'https://cloud.example.test/session/cloud-session'
  );
  expect(state.calls).toEqual([
    { goalId: 'goal', sessionId: 'source', connectionId: 'connection', expectedRevision: 3 }
  ]);
  expect(onMoved).toHaveBeenCalledOnce();
});
it('keeps pending and failure states distinct from an active cloud receipt', async () => {
  state.receipts = [
    { goalId: 'goal', connectionId: 'connection', sessionId: 'cloud-session', state: 'sealed' }
  ];
  state.fail = true;
  show();
  const button = await screen.findByRole('button', { name: '重试云端确认' });
  fireEvent.click(button);
  expect((await screen.findByRole('alert')).textContent).toContain('云端暂不可用');
  expect(screen.queryByRole('link', { name: '打开云端目标' })).toBeNull();
  expect(screen.getByText('本地已停止，等待云端确认。确认前请保持本机在线。')).not.toBeNull();
});
