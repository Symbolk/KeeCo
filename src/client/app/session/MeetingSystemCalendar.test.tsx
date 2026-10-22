import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import Page from '../../../../packages/plugins/src/builtin/meeting-agenda/client/page';

const state = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn(), permission: 'not-determined' }));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: state.get, apiCommand: state.command }));
beforeEach(() => {
  vi.clearAllMocks();
  state.permission = 'not-determined';
  state.get.mockImplementation(async (path: string) =>
    path.endsWith('/system-calendars')
      ? { permission: state.permission }
      : path.endsWith('/capability')
        ? { available: true, meetingSession: true }
        : { sources: [], events: [] }
  );
  state.command.mockImplementation(async (_path, body) =>
    body.action === 'authorize-calendar'
      ? {
          permission: 'granted',
          calendars: [{ id: 'external-calendar', title: '我的工作日历', account: '本机账号' }]
        }
      : { source: { id: 'server-issued-source' } }
  );
});

it('requests OS permission only on explicit action and connects the selected native calendar', async () => {
  render(<Page embedded assertActive={() => {}} />);
  fireEvent.click(await screen.findByRole('tab', { name: '日程来源' }));
  fireEvent.click(screen.getByRole('button', { name: '连接日历' }));
  const dialog = await screen.findByRole('dialog', { name: '系统日历' });
  expect(state.command).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '授权读取日历' }));
  expect(await within(dialog).findByText('我的工作日历')).toBeTruthy();
  expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
    action: 'authorize-calendar'
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '连接' }));
  await waitFor(() =>
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-calendar',
      calendarId: 'external-calendar'
    })
  );
});

it.each(['unavailable', 'denied'])(
  'reports %s without offering a fake connection',
  async (permission) => {
    state.permission = permission;
    render(<Page embedded assertActive={() => {}} />);
    fireEvent.click(await screen.findByRole('tab', { name: '日程来源' }));
    fireEvent.click(screen.getByRole('button', { name: '连接日历' }));
    const dialog = await screen.findByRole('dialog', { name: '系统日历' });
    expect(within(dialog).queryByRole('button', { name: '连接' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '授权读取日历' })).toBeNull();
    expect(state.command).not.toHaveBeenCalled();
    expect(
      within(dialog).getByText(
        permission === 'unavailable'
          ? '当前客户端不支持系统日历'
          : '请在系统设置中允许 KeeCo 读取日历'
      )
    ).toBeTruthy();
  }
);
