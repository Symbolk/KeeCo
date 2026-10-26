import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { HomeMeetingResearch } from './HomeMeetingResearch';

const get = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', () => ({ apiGet: get }));
afterEach(() => {
  cleanup();
  get.mockReset();
});
const row = {
  sessionId: 'session-one',
  title: '价格讨论',
  question: '流失原因是什么？',
  status: 'completed',
  updatedAt: ''
};
function mount(identity = 'owner') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <HomeMeetingResearch identity={identity} enabled />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, client };
}
it('opens the original session, shows real progress and loads the next page', async () => {
  get
    .mockResolvedValueOnce({ items: [row], nextCursor: 'next' })
    .mockResolvedValueOnce({ items: [{ ...row, sessionId: 'session-two', status: 'running' }] });
  mount();
  expect((await screen.findByRole('link', { name: /会后思考已完成/ })).getAttribute('href')).toBe(
    '/session/session-one'
  );
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await screen.findByRole('link', { name: /正在查证/ });
  expect(get).toHaveBeenLastCalledWith(
    '/api/v1/meeting-research?after=next',
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  );
});
it('keeps known results during a refresh failure and recovers with retry', async () => {
  get
    .mockResolvedValueOnce({ items: [row] })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ items: [{ ...row, status: 'failed' }] });
  const { client } = mount();
  await screen.findByRole('link', { name: /会后思考已完成/ });
  await client.invalidateQueries({ queryKey: ['home-dashboard', 'owner'] });
  await screen.findByRole('alert');
  expect(screen.getByRole('link', { name: /会后思考已完成/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('link', { name: /跟进未完成/ });
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
