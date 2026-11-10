import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Tooltip } from 'antd';
import { Button } from './Controls';
import { ComponentsProvider } from './ComponentsProvider';
import { Popconfirm } from './Popconfirm';
afterEach(cleanup);
it('opens a real dialog through nested triggers and keeps cancellation side-effect free', async () => {
  const confirm = vi.fn();
  render(
    <ComponentsProvider theme={{ token: { motion: false } }}>
      <Popconfirm title="Delete record?" okType="danger" onConfirm={confirm}>
        <Tooltip title="删除">
          <Button danger aria-label="删除记录">
            删除
          </Button>
        </Tooltip>
      </Popconfirm>
    </ComponentsProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: '删除记录' }));
  const dialog = await screen.findByRole('dialog', { name: 'Delete record?' });
  expect(confirm).not.toHaveBeenCalled();
  expect(
    within(dialog).getByRole('button', { name: '确认' }).classList.contains('ant-btn-variant-solid')
  ).toBe(true);
  expect(
    within(dialog)
      .getByRole('button', { name: '确认' })
      .classList.contains('ant-btn-color-dangerous')
  ).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '删除记录' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '确认' }));
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
});
it('retains failed confirmation for retry and prevents duplicate pending submission', async () => {
  let reject!: (reason: Error) => void;
  const confirm = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        })
    )
    .mockResolvedValue(undefined);
  render(
    <ComponentsProvider theme={{ token: { motion: false } }}>
      <Popconfirm title="移除记录？" onConfirm={confirm}>
        <Button>移除</Button>
      </Popconfirm>
    </ComponentsProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: '移除' }));
  const submit = within(await screen.findByRole('dialog')).getByRole('button', { name: '确认' });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(confirm).toHaveBeenCalledTimes(1);
  reject(new Error('network'));
  await screen.findByText('操作未完成，请重试。');
  fireEvent.click(submit);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(confirm).toHaveBeenCalledTimes(2);
});
