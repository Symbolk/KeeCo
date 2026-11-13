import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrowserTabStart } from './BrowserTabStart';
import { interactionsApi, type InteractionResourceSummary } from '@keeco/shared/api/interactions';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const resource: InteractionResourceSummary = {
  resourceId: 'browser-resource',
  kind: 'browser',
  status: 'active',
  fence: 1,
  createdAt: '2026-11-13T00:00:00Z',
  updatedAt: '2026-11-13T00:00:00Z'
};
function submit() {
  fireEvent.change(screen.getByRole('textbox', { name: '浏览器地址' }), {
    target: { value: 'example.com' }
  });
  fireEvent.click(screen.getByRole('button', { name: '打开网页' }));
}
it('opens the address directly without browsing other resource sessions', async () => {
  const list = vi.spyOn(interactionsApi, 'listResources');
  vi.spyOn(interactionsApi, 'launch').mockResolvedValue(resource);
  const open = vi.fn(() => true);
  render(<BrowserTabStart onOpen={open} />);
  submit();
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith({
      ...resource,
      url: 'https://example.com',
      title: 'https://example.com'
    })
  );
  expect(list).not.toHaveBeenCalled();
});
it('closes the newly created browser when its originating tab has gone away', async () => {
  let complete!: (value: InteractionResourceSummary) => void;
  vi.spyOn(interactionsApi, 'launch').mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  const stop = vi
    .spyOn(interactionsApi, 'stop')
    .mockResolvedValue({ stopped: true, stopConfirmed: true, leftovers: [] });
  const open = vi.fn(() => true);
  const view = render(<BrowserTabStart onOpen={open} />);
  submit();
  view.unmount();
  await act(async () => complete(resource));
  expect(open).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledWith(resource.resourceId, 'browser-tab-closed-during-launch');
});
it('keeps the failed address editable and retries the explicit navigation', async () => {
  const launch = vi
    .spyOn(interactionsApi, 'launch')
    .mockRejectedValueOnce(new Error('无法连接网页'))
    .mockResolvedValue(resource);
  const open = vi.fn(() => true);
  render(<BrowserTabStart onOpen={open} />);
  submit();
  expect((await screen.findByRole('alert')).textContent).toContain('无法连接网页');
  fireEvent.click(screen.getByRole('button', { name: '打开网页' }));
  await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  expect(launch).toHaveBeenCalledTimes(2);
});
