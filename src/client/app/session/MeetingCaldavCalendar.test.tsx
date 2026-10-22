import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    if (input.action === 'connect-caldav') state.connected = true;
    return { connectionId: 'backend-connection' };
  });
});
it.each([
  ['wecom', '企业微信'],
  ['tencent-meeting', '腾讯会议']
] as const)(
  'connects %s and selects a calendar without exposing its password',
  async (provider, label) => {
    const close = vi.fn(),
      connected = vi.fn(async () => {});
    render(
      <CaldavConnectionDialog
        provider={provider}
        open
        onClose={close}
        onConnected={connected}
        assertActive={() => {}}
      />
    );
    fireEvent.change(await screen.findByLabelText(`${label}同步账号`), {
      target: { value: 'calendar-user' }
    });
    const password = screen.getByLabelText(`${label}同步密码`);
    expect(password.getAttribute('type')).toBe('password');
    fireEvent.change(password, { target: { value: 'calendar-private-password' } });
      fireEvent.click(screen.getByRole('button', { name: '连接' }));
    await screen.findByText('我的日历');
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-caldav',
      provider,
      username: 'calendar-user',
      password: 'calendar-private-password'
    });
    expect(screen.queryByDisplayValue('calendar-private-password')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '同步' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(connected).toHaveBeenCalledOnce();
    expect(state.command).toHaveBeenLastCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-caldav-calendar',
      provider,
      connectionId: 'backend-connection',
      calendarId: 'https://provider.example/calendars/work/'
    });
  }
);
it('updates an existing password using its authoritative connection ID and clears the field after a failure', async () => {
  state.connected = true;
  render(
    <CaldavConnectionDialog
      provider="wecom"
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '更新密码' }));
  const username = screen.getByLabelText('企业微信同步账号');
  expect(username.getAttribute('readonly')).not.toBeNull();
  fireEvent.change(screen.getByLabelText('企业微信同步密码'), {
    target: { value: 'replacement-password' }
  });
  state.command.mockRejectedValueOnce(new Error('连接失败'));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByRole('alert');
  expect(state.command).toHaveBeenCalledExactlyOnceWith('/api/v1/meeting-agenda', {
    action: 'connect-caldav',
    provider: 'wecom',
    connectionId: 'backend-connection',
    username: 'calendar-user',
    password: 'replacement-password'
  });
  expect((screen.getByLabelText('企业微信同步密码') as HTMLInputElement).value).toBe('');
});
