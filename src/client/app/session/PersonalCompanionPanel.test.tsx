import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PersonalCompanionPanel } from './PersonalCompanionPanel';
const api = vi.hoisted(() => ({
  read: vi.fn(),
  visit: vi.fn(),
  handoff: vi.fn(),
  draft: vi.fn()
}));
vi.mock('./personalCompanionApi', () => ({ personalCompanionApi: api }));
vi.mock('./sessionApi', () => ({ createSessionDraft: api.draft }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'account', tenantId: 'tenant', id: 'member' } })
}));
const companion = {
  sessionId: 'source'
};
beforeEach(() => {
  vi.clearAllMocks();
  api.visit.mockResolvedValue({ status: 'started' });
  api.read.mockResolvedValue({ companion, handoffs: [{ id: 'target', title: '周计划' }] });
  api.draft.mockResolvedValue({ submissionToken: 'server-issued-token' });
});
afterEach(cleanup);
function mount() {
  render(
    <MemoryRouter initialEntries={['/session/source']}>
      <Routes>
        <Route path="/session/source" element={<PersonalCompanionPanel sessionId="source" />} />
        <Route path="/session/target" element={<p>普通会话</p>} />
      </Routes>
    </MemoryRouter>
  );
}
it('automatically starts the agent without a greeting card or configuration', async () => {
  mount();
  await waitFor(() => expect(api.visit).toHaveBeenCalledTimes(1));
  expect(api.visit).toHaveBeenCalledWith(expect.any(String), false);
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(screen.queryByText('自动更新个人记忆')).toBeNull();
  expect(screen.getByRole('link', { name: '考拉设置' }).getAttribute('href')).toBe(
    '/settings/companion'
  );
  expect(screen.queryByRole('button')).toBeNull();
  expect(api.read).not.toHaveBeenCalled();
  fireEvent.focus(window);
  await waitFor(() => expect(api.visit).toHaveBeenCalledTimes(2));
  cleanup();
  fireEvent.focus(window);
  expect(api.visit).toHaveBeenCalledTimes(2);
});
it('shows an honest retry when the agent cannot start', async () => {
  api.visit.mockRejectedValueOnce(new Error('unavailable'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  await waitFor(() => expect(api.visit).toHaveBeenLastCalledWith(expect.any(String), true));
  expect(screen.queryByRole('checkbox')).toBeNull();
});
