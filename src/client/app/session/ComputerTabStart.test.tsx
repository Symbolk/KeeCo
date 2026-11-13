import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { interactionsApi, type InteractionResourceSummary } from '../../shared/api/interactions';
import { ComputerTabStart } from './ComputerTabStart';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const resource = (kind: 'browser' | 'computer'): InteractionResourceSummary => ({
  resourceId: kind,
  kind,
  status: 'active',
  fence: 1,
  createdAt: '2026-10-27T00:00:00Z',
  updatedAt: '2026-10-27T00:00:00Z'
});

it('keeps the computer application launcher and opens its returned resource', async () => {
  vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({ resources: [] });
  vi.spyOn(interactionsApi, 'applications').mockResolvedValue({
    apps: [{ appRef: 'notes', name: '笔记' }]
  });
  vi.spyOn(interactionsApi, 'launch').mockResolvedValue(resource('computer'));
  const open = vi.fn();
  render(<ComputerTabStart onOpenResource={open} />);
  fireEvent.click(await screen.findByRole('button', { name: '笔记' }));
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith({ ...resource('computer'), title: '笔记' })
  );
  expect(interactionsApi.launch).toHaveBeenCalledWith({ kind: 'computer', appRef: 'notes' });
});

it('keeps application capability errors visible after resource discovery and lets the user retry', async () => {
  vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({ resources: [] });
  const apps = vi
    .spyOn(interactionsApi, 'applications')
    .mockRejectedValueOnce(new Error('未连接电脑'))
    .mockResolvedValue({ apps: [{ appRef: 'notes', name: '笔记' }] });
  render(<ComputerTabStart onOpenResource={vi.fn()} />);
  await screen.findByText(/未连接电脑/);
  expect(apps).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  await screen.findByRole('button', { name: '笔记' });
  expect(screen.queryByText(/未连接电脑/)).toBeNull();
});
