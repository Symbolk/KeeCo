import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CaldavConnectionDialog } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/caldav-connection';

const state = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn(), connected: false }));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: state.get, apiCommand: state.command }));
beforeEach(() => {
  vi.clearAllMocks();
  state.connected = false;
  state.get.mockImplementation(async (path: string) =>
    path.endsWith('/calendars')
      ? { calendars: [{ id: 'https://provider.example/calendars/work/', title: '我的日历' }] }
      : {
          connections: state.connected
            ? [{ id: 'backend-connection', label: 'calendar-user', status: 'active' }]
            : []
        }
  );
  state.command.mockImplementation(async (_path, input) => {
    if (input.action === 'connect-calendar') state.connected = true;
    return { connectionId: 'backend-connection' };
  });
});
it('connects with explicit calendar credentials and clears the password before choosing a calendar', async () => {
  render(
    <CaldavConnectionDialog
      provider="tencent-meeting"
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.change(await screen.findByLabelText('同步账号'), {
    target: { value: 'calendar-user' }
  });
  fireEvent.change(screen.getByLabelText('日历同步密码'), {
    target: { value: 'isolated-sync-password' }
  });
  fireEvent.click(screen.getByRole('button', { name: '连接并读取日历' }));
  await screen.findByText('我的日历');
  expect(state.command).toHaveBeenCalledWith('/api/v1/connectors/tencent-meeting', {
    action: 'connect-calendar',
    username: 'calendar-user',
    password: 'isolated-sync-password'
  });
  expect((screen.getByLabelText('日历同步密码') as HTMLInputElement).value).toBe('');
});
it.each(['tencent-meeting'] as const)(
  'retains selection and disconnection for an existing %s connection',
  async (provider) => {
    state.connected = true;
    const connected = vi.fn(async () => {});
    const close = vi.fn();
    render(
      <CaldavConnectionDialog
        provider={provider}
        open
        onClose={close}
        onConnected={connected}
        assertActive={() => {}}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: '选择日历' }));
    await screen.findByText('我的日历');
    fireEvent.click(screen.getByRole('button', { name: '同步' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-caldav-calendar',
      provider,
      connectionId: 'backend-connection',
      calendarId: 'https://provider.example/calendars/work/'
    });
    fireEvent.click(screen.getByRole('button', { name: '断开连接' }));
    const confirm = await screen.findByRole('dialog', { name: '断开「calendar-user」的连接？' });
    fireEvent.click(within(confirm).getByRole('button', { name: '断开连接' }));
    await waitFor(() =>
      expect(state.command).toHaveBeenLastCalledWith('/api/v1/connectors/tencent-meeting', {
        action: 'disconnect-calendar',
        connectionId: 'backend-connection'
      })
    );
  }
);

it('retries a failed connection read without losing entered credentials or creating a connection', async () => {
  state.get.mockRejectedValueOnce(new Error('网络不可用'));
  render(
    <CaldavConnectionDialog
      provider="tencent-meeting"
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  await screen.findByRole('alert');
  fireEvent.change(screen.getByLabelText('同步账号'), { target: { value: 'calendar-user' } });
  fireEvent.change(screen.getByLabelText('日历同步密码'), {
    target: { value: 'isolated-password' }
  });
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect(screen.getByLabelText('同步账号')).toHaveProperty('value', 'calendar-user');
  expect(screen.getByLabelText('日历同步密码')).toHaveProperty('value', 'isolated-password');
  expect(state.command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '连接并读取日历' }));
  await screen.findByText('我的日历');
  expect(screen.queryByRole('button', { name: '选择日历' })).toBeNull();
});
