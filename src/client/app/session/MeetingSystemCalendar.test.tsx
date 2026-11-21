import { ApiError } from '@keeco/shared/api';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { fireEvent, render as renderView, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import Page from '../../../../packages/plugins/src/modules/meeting-agenda/client/page';
const get = vi.hoisted(() =>
  vi.fn(async (path: string) =>
    path.endsWith('/capability')
      ? { available: true, manualCreate: true }
      : { sources: [], events: [] }
  )
);
const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({ apiGet: get, apiCommand: command }));
it('offers only the two supported meeting sources and no native discovery or manual-source detour', async () => {
  render(<Page embedded assertActive={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: '日程来源' }));
  expect(screen.getByText('飞书日历')).toBeTruthy();
  expect(screen.getByText('腾讯会议')).toBeTruthy();
  expect(screen.getAllByText('尚未连接')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '添加飞书日历' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '添加腾讯会议来源' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '连接日历' })).toBeNull();
  expect(screen.queryByRole('button', { name: '自动发现日历' })).toBeNull();
  expect(screen.queryByRole('button', { name: '手动添加' })).toBeNull();
  expect(get.mock.calls.some(([path]) => path.includes('system-calendars'))).toBe(false);
});

function render(element: ReactElement) {
  return renderView(element, { wrapper: MemoryRouter });
}

it('retains a manual draft and request key after a failed save, then saves through the real domain API contract', async () => {
  command
    .mockRejectedValueOnce(new Error('保存失败'))
    .mockResolvedValueOnce({ event: { id: 'server-event' } });
  render(<Page embedded assertActive={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建日程' }));
  fireEvent.change(screen.getByLabelText('标题'), { target: { value: '设计评审' } });
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2026-12-01 10:00:23' } });
  fireEvent.keyDown(screen.getByLabelText('开始时间'), { key: 'Enter', code: 'Enter' });
  fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '2026-12-01 11:00:47' } });
  fireEvent.keyDown(screen.getByLabelText('结束时间'), { key: 'Enter', code: 'Enter' });
  fireEvent.change(screen.getByLabelText('时区'), { target: { value: '+08:00' } });
  fireEvent.click(screen.getByRole('button', { name: '创建日程' }));
  await screen.findByText('保存失败');
  expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('设计评审');
  fireEvent.click(screen.getByRole('button', { name: '创建日程' }));
  await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
  expect(command.mock.calls[0]).toEqual(command.mock.calls[1]);
  expect(command.mock.calls[1]![1]).toMatchObject({
    action: 'create-personal-event',
    event: {
      title: '设计评审',
      startsAt: '2026-12-01T10:00:23+08:00',
      endsAt: '2026-12-01T11:00:47+08:00'
    }
  });
});

it('retains edited fields when retrying an uncertain committed command conflicts', async () => {
  command.mockReset();
  command.mockRejectedValueOnce(new Error('响应丢失')).mockRejectedValueOnce(
    new ApiError(409, '原请求已创建日程，当前修改尚未保存。', {
      error: { code: 'agenda_command_conflict' }
    })
  );
  render(<Page embedded assertActive={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: '新建日程' }));
  fireEvent.change(screen.getByLabelText('标题'), { target: { value: '原日程' } });
  fireEvent.change(screen.getByLabelText('开始时间'), { target: { value: '2026-12-01 10:00:23' } });
  fireEvent.keyDown(screen.getByLabelText('开始时间'), { key: 'Enter', code: 'Enter' });
  fireEvent.change(screen.getByLabelText('结束时间'), { target: { value: '2026-12-01 11:00:47' } });
  fireEvent.keyDown(screen.getByLabelText('结束时间'), { key: 'Enter', code: 'Enter' });
  fireEvent.click(screen.getByRole('button', { name: '创建日程' }));
  await screen.findByText('响应丢失');
  fireEvent.change(screen.getByLabelText('标题'), { target: { value: '编辑后的日程' } });
  fireEvent.click(screen.getByRole('button', { name: '创建日程' }));
  await screen.findByText('原请求已创建日程，当前修改尚未保存。');
  expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('编辑后的日程');
  expect(command.mock.calls[0]![1].commandKey).toBe(command.mock.calls[1]![1].commandKey);
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.submit(screen.getByLabelText('标题').closest('form')!);
  expect(command).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '保留当前内容，另建日程' }));
  expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('编辑后的日程');
  expect(command).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: '创建日程' }));
  await waitFor(() => expect(command).toHaveBeenCalledTimes(3));
  expect(command.mock.calls[2]![1].commandKey).not.toBe(command.mock.calls[1]![1].commandKey);
});
