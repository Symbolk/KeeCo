import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SessionStart from './SessionStart';
const get = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api', () => ({ apiGet: get }));
afterEach(cleanup);
beforeEach(() => {
  get.mockReset();
});
it('shows grounded cards and only prefills the composer when selected', async () => {
  get.mockResolvedValue({
    recommendations: [
      { id: 'highlight', title: '上线验收', source: '重点', prompt: '核对上线验收结果' }
    ]
  });
  const select = vi.fn();
  render(
    <MemoryRouter>
      <SessionStart onSelect={select} />
    </MemoryRouter>
  );
  fireEvent.click(await screen.findByRole('button', { name: /上线验收/ }));
  expect(select).toHaveBeenCalledWith('核对上线验收结果');
  expect(get).toHaveBeenCalledTimes(1);
  expect(get).toHaveBeenCalledWith('/api/v1/session-recommendations', {
    query: { projectId: undefined, sessionId: undefined }
  });
  expect(screen.queryByText('文档撰写')).toBeNull();
});
it('has no default scenarios when there is no personal material', async () => {
  get.mockResolvedValue({ recommendations: [] });
  render(
    <MemoryRouter>
      <SessionStart onSelect={vi.fn()} />
    </MemoryRouter>
  );
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByRole('group', { name: '为你推荐' })).toBeNull();
  expect(screen.queryByText('文档撰写')).toBeNull();
});
it('does not fetch personal recommendations while signed out or locked', () => {
  render(
    <MemoryRouter>
      <SessionStart disabled onSelect={vi.fn()} />
    </MemoryRouter>
  );
  expect(get).not.toHaveBeenCalled();
});
