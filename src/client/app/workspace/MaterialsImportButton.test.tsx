import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MaterialsImportButton } from './MaterialsImportButton';
import { FILE_CATALOG_CHANGED } from './fileCatalogOperations';
const state = vi.hoisted(() => ({
  owner: 'owner-one',
  readOnly: false,
  upload: vi.fn(),
  success: vi.fn(),
  error: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { kind: 'local-owner', ownerId: state.owner } })
}));
vi.mock('@keeco/shared/api/agentAttachments', () => ({ uploadAgentAttachment: state.upload }));
vi.mock('../../shared/hooks/useFileReadOnlyPresentation', () => ({
  useFileReadOnlyPresentation: () => state.readOnly
}));
vi.mock('@keeco/components/basic', async (original) => ({
  ...(await original<typeof import('@keeco/components/basic')>()),
  App: { useApp: () => ({ message: { success: state.success, error: state.error } }) }
}));
beforeEach(() => {
  state.owner = 'owner-one';
  state.readOnly = false;
  vi.clearAllMocks();
  state.upload.mockResolvedValue({});
});
afterEach(cleanup);
function choose(files: File[]) {
  const input = document.querySelector('input[type="file"]');
  if (!input) throw new Error('File selection is unavailable');
  fireEvent.change(input, { target: { files } });
}
it('imports through the existing owner API and refreshes the catalog after completion', async () => {
  const changed = vi.fn();
  window.addEventListener(FILE_CATALOG_CHANGED, changed);
  try {
    render(<MaterialsImportButton />);
    const file = new File(['isolated'], 'fixture.txt', { type: 'text/plain' });
    choose([file]);
    await waitFor(() => expect(state.success).toHaveBeenCalled());
    expect(state.upload).toHaveBeenCalledWith(file);
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    window.removeEventListener(FILE_CATALOG_CHANGED, changed);
  }
});
it('reports partial progress and does not automatically retry or import the remaining files', async () => {
  state.upload.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('denied'));
  render(<MaterialsImportButton />);
  choose(['one', 'two', 'three'].map((name) => new File(['fixture'], name + '.txt')));
  await waitFor(() => expect(state.error).toHaveBeenCalled());
  expect(state.upload).toHaveBeenCalledTimes(2);
  expect(state.error.mock.calls[0]![0]).toContain('denied');
  expect(state.error.mock.calls[0]![0]).toContain('已导入 1 个文件');
  expect(state.success).not.toHaveBeenCalled();
});
it('stops the remaining batch when the active owner changes', async () => {
  let finish!: () => void;
  state.upload.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({});
      })
  );
  const view = render(<MaterialsImportButton />);
  choose([new File(['one'], 'one.txt'), new File(['two'], 'two.txt')]);
  await waitFor(() => expect(state.upload).toHaveBeenCalledOnce());
  state.owner = 'owner-two';
  view.rerender(<MaterialsImportButton />);
  await act(async () => finish());
  expect(state.upload).toHaveBeenCalledOnce();
  expect(state.success).not.toHaveBeenCalled();
  expect(state.error).not.toHaveBeenCalled();
});
it('does not expose import on a read-only surface', () => {
  state.readOnly = true;
  render(<MaterialsImportButton />);
  expect(screen.queryByRole('button', { name: '导入' })).toBeNull();
  expect(state.upload).not.toHaveBeenCalled();
});
