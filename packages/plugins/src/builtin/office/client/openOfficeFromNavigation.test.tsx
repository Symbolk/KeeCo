import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { OpenOfficeFromNavigation } from './openOfficeFromNavigation';
const open = vi.hoisted(() => vi.fn<() => boolean | Promise<boolean>>());
vi.mock('./OfficePreview', () => ({
  useOfficePreview: () => ({ openOfficePreview: open })
}));
const file = { documentId: 'original-document', name: '原文档' };
function Surface() {
  const location = useLocation();
  return (
    <>
      <OpenOfficeFromNavigation />
      <output>{JSON.stringify(location.state)}</output>
    </>
  );
}
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  open.mockReset();
});
it('consumes synchronous successful document navigation without losing unrelated route state', async () => {
  open.mockReturnValue(true);
  render(
    <MemoryRouter
      initialEntries={[
        { pathname: '/session', state: { openOfficeDocument: file, retained: 'context' } }
      ]}
    >
      <Surface />
    </MemoryRouter>
  );
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('{"retained":"context"}')
  );
  expect(sessionStorage.getItem('keeco.open-office-document')).toBeNull();
});
it('retains a failed asynchronous handoff for retry after the original surface reopens', async () => {
  open.mockRejectedValueOnce(new Error('temporarily unavailable'));
  const view = render(
    <MemoryRouter initialEntries={[{ pathname: '/session', state: { openOfficeDocument: file } }]}>
      <Surface />
    </MemoryRouter>
  );
  await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(JSON.parse(sessionStorage.getItem('keeco.open-office-document')!)).toEqual(file);
  view.unmount();
  open.mockResolvedValue(true);
  render(
    <MemoryRouter initialEntries={['/session']}>
      <Surface />
    </MemoryRouter>
  );
  await waitFor(() => expect(sessionStorage.getItem('keeco.open-office-document')).toBeNull());
});
