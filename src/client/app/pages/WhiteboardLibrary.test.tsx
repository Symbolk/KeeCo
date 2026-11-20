import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { WhiteboardSurface } from '@keeco/plugins/builtin/whiteboard/client';
vi.mock('../../../../packages/plugins/src/modules/whiteboard/client/Canvas', () => ({
  WhiteboardCanvas: () => null
}));
const api = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('@keeco/shared/api/client', async (original) => ({
  ...(await original<object>()),
  apiGet: api.get,
  apiCommand: api.command
}));
beforeEach(() => vi.clearAllMocks());
const row = (id: string) => ({ id, title: `Board ${id}`, updatedAt: '2026-01-01T00:00:00.000Z' });
const props = { tabKey: 'library', registerGuard: vi.fn(), onOpen: vi.fn(), onAsk: vi.fn() };
it('keeps loaded rows on page failure and retries the same cursor without duplicates', async () => {
  api.get
    .mockResolvedValueOnce({ items: [row('first')], nextCursor: 'next' })
    .mockRejectedValueOnce(new Error('Page unavailable'))
    .mockResolvedValueOnce({ items: [row('first'), row('older')], nextCursor: null });
  render(<WhiteboardSurface {...props} />);
  await screen.findByRole('button', { name: /Board first/ });
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: /Board first/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('button', { name: /Board older/ });
  expect(screen.getAllByRole('button', { name: /Board first/ })).toHaveLength(1);
  expect(api.get.mock.calls[1]).toEqual(api.get.mock.calls[2]);
  expect(api.get.mock.calls[1]).toEqual([
    '/api/v1/whiteboards/page',
    { query: { limit: 50, cursor: 'next' }, inheritTenantScope: false }
  ]);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
});
it('restores loaded pages and focused row after returning from a board', async () => {
  api.get.mockImplementation((path: string, options?: { query?: { cursor?: string } }) =>
    Promise.resolve(
      path.includes('/page')
        ? options?.query?.cursor
          ? { items: [row('older')], nextCursor: null }
          : { items: [row('first')], nextCursor: 'next' }
        : {
            ...row('older'),
            ownerId: 'owner',
            version: 1,
            createdAt: '',
            objects: [],
            operations: [],
            scopes: [],
            notes: []
          }
    )
  );
  const view = render(<WhiteboardSurface {...props} />);
  await screen.findByRole('button', { name: /Board first/ });
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  const older = await screen.findByRole('button', { name: /Board older/ });
  older.focus();
  fireEvent.click(older);
  view.rerender(<WhiteboardSurface {...props} boardId="older" />);
  await screen.findByTitle('Board older');
  view.rerender(<WhiteboardSurface {...props} />);
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /Board older/ })).toBe(document.activeElement)
  );
  expect(screen.getByRole('button', { name: /Board first/ })).toBeTruthy();
});
it('ignores an old page after leaving the library and does not duplicate pending requests', async () => {
  let finish!: (value: unknown) => void;
  api.get
    .mockResolvedValueOnce({ items: [row('first')], nextCursor: 'next' })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValue({
      ...row('board'),
      version: 1,
      objects: [],
      operations: [],
      scopes: [],
      notes: []
    });
  const view = render(<WhiteboardSurface {...props} />);
  await screen.findByRole('button', { name: /Board first/ });
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  expect(api.get).toHaveBeenCalledTimes(2);
  view.rerender(<WhiteboardSurface {...props} boardId="board" />);
  await screen.findByTitle('Board board');
  await act(async () => finish({ items: [row('stale')], nextCursor: null }));
  expect(screen.queryByRole('button', { name: /Board stale/ })).toBeNull();
});

it('clears cached titles on a permission rejection and can reload after permission is restored', async () => {
  api.get
    .mockResolvedValueOnce({ items: [row('private')], nextCursor: 'next' })
    .mockRejectedValueOnce(Object.assign(new Error('Access revoked'), { status: 403 }))
    .mockResolvedValueOnce({ items: [row('restored')], nextCursor: null });
  render(<WhiteboardSurface {...props} />);
  await screen.findByRole('button', { name: /Board private/ });
  fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: /Board private/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('button', { name: /Board restored/ });
  expect(api.get.mock.calls[2]).toEqual([
    '/api/v1/whiteboards/page',
    { query: { limit: 50 }, inheritTenantScope: false }
  ]);
});
