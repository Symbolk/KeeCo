import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiError } from '@keeco/shared/api';
import { OfficeCreateFileDialog, OfficeImportFileDialog } from './OfficeFileActions';
const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  apiQuery: api.read,
  apiRequest: api.write
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const entry = {
  id: 'authoritative-file',
  kind: 'document',
  name: 'report.txt',
  mediaType: 'text/plain',
  sizeBytes: 4,
  version: 2,
  updatedAt: ''
};
const file = new File(['body'], 'report.txt', { type: 'text/plain' });
const collision = () =>
  new ApiError(409, '同名文件', {
    error: { details: { collisions: [{ ...entry, digest: 'a'.repeat(64), format: 'text' }] } }
  });

it('retries a failed open after creation without creating another file', async () => {
  api.write.mockResolvedValue({ id: entry.id });
  api.read.mockRejectedValueOnce(Error('read failed')).mockResolvedValue(entry);
  const created = vi.fn();
  render(
    <OfficeCreateFileDialog type="txt" parentId={null} onCreated={created} onClose={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
  await screen.findByRole('button', { name: '重试打开' });
  fireEvent.click(screen.getByRole('button', { name: '重试打开' }));
  await waitFor(() => expect(created).toHaveBeenCalledExactlyOnceWith(entry));
  expect(api.write).toHaveBeenCalledTimes(1);
});

it('keeps both files only after a human confirms the conflict decision', async () => {
  api.write.mockRejectedValueOnce(collision()).mockResolvedValue({ id: entry.id });
  api.read.mockResolvedValue(entry);
  const created = vi.fn();
  render(
    <OfficeImportFileDialog file={file} parentId="folder" onCreated={created} onClose={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: /导\s*入/ }));
  await screen.findByRole('radio', { name: '保留两份，自动命名新文件' });
  expect(created).not.toHaveBeenCalled();
  expect(api.write).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: /导\s*入/ }));
  await waitFor(() => expect(created).toHaveBeenCalledExactlyOnceWith(entry));
  const options = api.write.mock.calls[1]![1];
  expect(options.rawBody.get('mode')).toBe('keep-both');
  expect(options.rawBody.get('parentId')).toBe('folder');
  expect(options.rawBody.get('file').name).toBe(file.name);
  expect(options.rawBody.get('targetId')).toBeNull();
});

it('updates only the explicitly selected canonical file and displayed baseline', async () => {
  api.write.mockRejectedValueOnce(collision()).mockResolvedValue({ id: entry.id });
  api.read.mockResolvedValue(entry);
  render(
    <OfficeImportFileDialog file={file} parentId={null} onCreated={vi.fn()} onClose={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: /导\s*入/ }));
  fireEvent.click(await screen.findByRole('radio', { name: '更新指定文档，保留旧版本' }));
  fireEvent.click(screen.getByRole('button', { name: '更新文件' }));
  await waitFor(() => expect(api.write).toHaveBeenCalledTimes(2));
  const body = api.write.mock.calls[1]![1].rawBody as FormData;
  expect(body.get('mode')).toBe('replace');
  expect(body.get('targetId')).toBe(entry.id);
  expect(body.get('baseVersion')).toBe('2');
  expect(body.get('baseDigest')).toBe('a'.repeat(64));
});

it('retries a lost response with the same request key instead of silently issuing another import', async () => {
  api.write.mockRejectedValueOnce(Error('response lost')).mockResolvedValue({ id: entry.id });
  api.read.mockResolvedValue(entry);
  const created = vi.fn();
  render(
    <OfficeImportFileDialog file={file} parentId={null} onCreated={created} onClose={vi.fn()} />
  );
  fireEvent.click(screen.getByRole('button', { name: /导\s*入/ }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: /导\s*入/ }));
  await waitFor(() => expect(created).toHaveBeenCalledExactlyOnceWith(entry));
  expect(api.write.mock.calls[0]![1].headers['Idempotency-Key']).toBe(
    api.write.mock.calls[1]![1].headers['Idempotency-Key']
  );
});

it('aborts a cancelled import and never opens a late response', async () => {
  let finish!: (result: { id: string }) => void;
  api.write.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const created = vi.fn();
  const closed = vi.fn();
  render(
    <OfficeImportFileDialog file={file} parentId={null} onCreated={created} onClose={closed} />
  );
  fireEvent.click(screen.getByRole('button', { name: /导\s*入/ }));
  await screen.findByRole('button', { name: '取消导入' });
  fireEvent.click(screen.getByRole('button', { name: '取消导入' }));
  expect(closed).toHaveBeenCalledTimes(1);
  expect(api.write.mock.calls[0]![1].signal.aborted).toBe(true);
  finish({ id: entry.id });
  await waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  expect(created).not.toHaveBeenCalled();
});

it('does not let a late cancelled response replace a subsequently chosen file', async () => {
  let finish!: (result: { id: string }) => void;
  api.write
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValue({ id: 'new-file' });
  api.read.mockResolvedValue({ ...entry, id: 'new-file', name: 'other.txt' });
  const created = vi.fn();
  const closed = vi.fn();
  const view = render(
    <OfficeImportFileDialog file={file} parentId={null} onCreated={created} onClose={closed} />
  );
  fireEvent.click(screen.getByRole('button', { name: '导入' }));
  fireEvent.click(await screen.findByRole('button', { name: '取消导入' }));
  view.rerender(
    <OfficeImportFileDialog
      file={new File(['other'], 'other.txt')}
      parentId={null}
      onCreated={created}
      onClose={closed}
    />
  );
  await act(async () => {
    finish({ id: 'cancelled-file' });
  });
  fireEvent.click(screen.getByRole('button', { name: '导入' }));
  await waitFor(() =>
    expect(created).toHaveBeenCalledWith(expect.objectContaining({ id: 'new-file' }))
  );
  expect(api.write).toHaveBeenCalledTimes(2);
});
