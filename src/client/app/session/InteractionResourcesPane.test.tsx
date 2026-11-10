import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { interactionsApi, type InteractionResourceSummary } from '../../shared/api/interactions';
import { InteractionResourcesPane } from './InteractionResourcesPane';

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

it('keeps the browser launcher available when there are no running resources', async () => {
  vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({ resources: [] });
  vi.spyOn(interactionsApi, 'launch').mockResolvedValue(resource('browser'));
  const open = vi.fn();
  render(<InteractionResourcesPane kind="browser" onOpenResource={open} />);
  fireEvent.change(screen.getByRole('textbox', { name: '网址' }), {
    target: { value: 'example.com' }
  });
  fireEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(resource('browser')));
  expect(interactionsApi.launch).toHaveBeenCalledWith({
    kind: 'browser',
    url: 'https://example.com'
  });
  expect(interactionsApi.listResources).toHaveBeenCalledWith('browser');
});

it('opens existing resources directly in their workspace tab and filters by kind', async () => {
  vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({
    resources: [resource('browser'), resource('computer')]
  });
  const open = vi.fn();
  render(<InteractionResourcesPane kind="browser" onOpenResource={open} />);
  fireEvent.click(await screen.findByRole('button', { name: /浏览器/ }));
  expect(open).toHaveBeenCalledWith(resource('browser'));
  expect(screen.queryByRole('button', { name: /计算机/ })).toBeNull();
  expect(screen.queryByRole('region', { name: '交互控制' })).toBeNull();
});

it('keeps the computer application launcher and opens its returned resource', async () => {
  vi.spyOn(interactionsApi, 'listResources').mockResolvedValue({ resources: [] });
  vi.spyOn(interactionsApi, 'applications').mockResolvedValue({
    apps: [{ appRef: 'notes', name: '笔记' }]
  });
  vi.spyOn(interactionsApi, 'launch').mockResolvedValue(resource('computer'));
  const open = vi.fn();
  render(<InteractionResourcesPane kind="computer" onOpenResource={open} />);
  fireEvent.click(await screen.findByRole('button', { name: '笔记' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(resource('computer')));
  expect(interactionsApi.launch).toHaveBeenCalledWith({ kind: 'computer', appRef: 'notes' });
});

it('shows resource lookup failures without inventing a resource', async () => {
  vi.spyOn(interactionsApi, 'listResources').mockRejectedValue(new Error('资源读取失败'));
  const open = vi.fn();
  render(<InteractionResourcesPane kind="browser" onOpenResource={open} />);
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '资源读取失败');
  expect(open).not.toHaveBeenCalled();
});
