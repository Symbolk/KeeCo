import { cleanup, fireEvent, render as renderBase, screen, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmActionButton } from './ConfirmActionButton';

afterEach(cleanup);
describe('ConfirmActionButton', () => {
  it('requires an explicit confirmation and lets cancellation leave data untouched', async () => {
    const remove = vi.fn();
    render(<ConfirmActionButton onConfirm={remove}>删除条目</ConfirmActionButton>);
    fireEvent.click(screen.getByRole('button', { name: '删除条目' }));
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '删除条目' }));
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  });
  it('keeps a failed operation open for retry', async () => {
    const remove = vi.fn().mockRejectedValueOnce(new Error('failure')).mockResolvedValue(undefined);
    render(<ConfirmActionButton onConfirm={remove}>删除</ConfirmActionButton>);
    fireEvent.click(screen.getByRole('button', { name: /删\s*除/ }));
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));
    expect(await screen.findByText('操作未完成，请重试。')).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /确\s*认/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(remove).toHaveBeenCalledTimes(2);
  });
  it('prevents duplicate submission while pending', async () => {
    let resolve!: () => void;
    const remove = vi.fn(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        })
    );
    render(<ConfirmActionButton onConfirm={remove}>移除</ConfirmActionButton>);
    fireEvent.click(screen.getByRole('button', { name: /移\s*除/ }));
    const confirm = screen.getByRole('button', { name: /确\s*认/ });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(remove).toHaveBeenCalledTimes(1);
    resolve();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('does not open a dialog for a disabled action', () => {
    const remove = vi.fn();
    render(
      <ConfirmActionButton disabled onConfirm={remove}>
        删除
      </ConfirmActionButton>
    );
    fireEvent.click(screen.getByRole('button', { name: /删\s*除/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });
});

function render(node: ReactNode) {
  return renderBase(<ConfigProvider theme={{ token: { motion: false } }}>{node}</ConfigProvider>);
}
