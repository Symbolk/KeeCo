import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pluginMarketApi } from '../api/pluginMarket';
import { BundleImportForm } from './BundleImportForm';

const accepted = {
  requestId: 'request',
  releaseDigest: `sha256:${'a'.repeat(64)}`,
  decision: 'approved' as const
};
function show(onImported = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <BundleImportForm onImported={onImported} />
    </QueryClientProvider>
  );
  return onImported;
}
function select(file = new File(['bundle bytes'], 'plugin.bundle.zip')) {
  fireEvent.change(screen.getByLabelText('插件发行包'), { target: { files: [file] } });
  return file;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('BundleImportForm', () => {
  it('uploads the selected bundle with explicit admission and does not install it', async () => {
    const upload = vi.spyOn(pluginMarketApi, 'importBundle').mockResolvedValue(accepted);
    const install = vi.spyOn(pluginMarketApi, 'installFromPlan');
    const onImported = show();
    const file = select();
    fireEvent.click(screen.getByRole('button', { name: '上传并上架' }));
    expect(await screen.findByText('发行包已验证并加入企业目录，可以选择版本安装。')).toBeTruthy();
    expect(upload).toHaveBeenCalledWith(file, true, expect.any(String), expect.any(AbortSignal));
    expect(onImported).toHaveBeenCalledOnce();
    expect(install).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: '上传并上架' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('reuses the idempotency key after an uncertain upload response', async () => {
    const upload = vi
      .spyOn(pluginMarketApi, 'importBundle')
      .mockRejectedValueOnce(new Error('连接中断'))
      .mockResolvedValueOnce(accepted);
    show();
    select();
    fireEvent.click(screen.getByRole('button', { name: '上传并上架' }));
    await screen.findByText('连接中断');
    fireEvent.click(screen.getByRole('button', { name: '上传并上架' }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(2));
    expect(upload.mock.calls[0][2]).toBe(upload.mock.calls[1][2]);
  });

  it('supports intake without admission and rejects oversized files locally', async () => {
    const upload = vi
      .spyOn(pluginMarketApi, 'importBundle')
      .mockResolvedValue({ ...accepted, decision: 'submitted' });
    show();
    const huge = new File(['x'], 'huge.zip');
    Object.defineProperty(huge, 'size', { value: 8 * 1024 * 1024 * 1024 + 1 });
    select(huge);
    expect(screen.getByRole('alert').textContent).toContain('8 GiB');
    expect(upload).not.toHaveBeenCalled();
    const file = select();
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: '上传待审核' }));
    await screen.findByText('发行包已验证，等待企业准入审核。');
    expect(upload).toHaveBeenCalledWith(file, false, expect.any(String), expect.any(AbortSignal));
  });
});
