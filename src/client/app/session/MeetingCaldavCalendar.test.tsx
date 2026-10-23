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
it.each(['wecom', 'tencent-meeting'] as const)(
  'does not ask for sync credentials when %s web authorization is unavailable',
  async (provider) => {
    render(
      <CaldavConnectionDialog
        provider={provider}
        open
        onClose={() => {}}
        onConnected={async () => {}}
        assertActive={() => {}}
      />
    );
    await screen.findByText('网页授权暂不可用，可通过已接入的系统日历同步。');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByText('同步密码')).toBeNull();
    expect(state.command).not.toHaveBeenCalled();
  }
);
it.each(['wecom', 'tencent-meeting'] as const)(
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
    fireEvent.click(screen.getByRole('button', { name: '断开' }));
    await waitFor(() =>
      expect(state.command).toHaveBeenLastCalledWith('/api/v1/meeting-agenda', {
        action: 'disconnect-caldav',
        provider,
        connectionId: 'backend-connection'
      })
    );
  }
);
