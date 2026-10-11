import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PersonalCompanionPanel } from './PersonalCompanionPanel';
const api = vi.hoisted(() => ({
  read: vi.fn(),
  visit: vi.fn(),
  configure: vi.fn(),
  handoff: vi.fn(),
  draft: vi.fn()
}));
vi.mock('./personalCompanionApi', () => ({ personalCompanionApi: api }));
vi.mock('./sessionApi', () => ({ createSessionDraft: api.draft }));
const companion = {
  sessionId: 'source',
  greeting: '你希望我回答时先给简短结论吗？',
  autoRemember: true,
  revision: 1
};
beforeEach(() => {
  vi.clearAllMocks();
  api.visit.mockResolvedValue({ greeting: { text: companion.greeting, day: '2026-10-11' } });
  api.read.mockResolvedValue({ companion, handoffs: [{ id: 'target', title: '周计划' }] });
  api.configure.mockResolvedValue({
    companion: { ...companion, autoRemember: false, revision: 2 }
  });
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
it('shows the real opening, persists the memory switch and links related conversations', async () => {
  mount();
  expect(await screen.findByText(companion.greeting)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox'));
  await waitFor(() => expect(api.configure).toHaveBeenCalledWith(false, 1));
  await waitFor(() =>
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
  );
  fireEvent.click(screen.getByText('关联会话 · 1'));
  expect(screen.getByRole('link', { name: '周计划' }).getAttribute('href')).toBe('/session/target');
});
it('keeps the same summary and server token after an unknown handoff response', async () => {
  api.handoff
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValueOnce({ sessionId: 'target' });
  mount();
  await screen.findByText(companion.greeting);
  fireEvent.click(screen.getByRole('button', { name: '新建普通会话' }));
  fireEvent.change(screen.getByRole('textbox', { name: '任务摘要' }), {
    target: { value: '制定周计划' }
  });
  fireEvent.click(screen.getByRole('button', { name: '新建并打开' }));
  await screen.findByRole('button', { name: /重试并打开/ });
  await waitFor(() => expect(api.handoff).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: /重试并打开/ }));
  await screen.findByText('普通会话');
  expect(api.draft).toHaveBeenCalledTimes(1);
  expect(api.handoff.mock.calls).toEqual([
    ['制定周计划', 'server-issued-token'],
    ['制定周计划', 'server-issued-token']
  ]);
});
