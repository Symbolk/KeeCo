import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CalendarDiscoveryDialog } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/discovery';
const command = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/api/client', () => ({
  apiCommand: (...args: unknown[]) => command(...args)
}));
const reference = { provider: 'system-calendar', calendarId: 'work' };
beforeEach(() => {
  command.mockReset();
});
it('preselects new discoveries, leaves disabled sources opt-in and submits one batch with partial failure visible', async () => {
  command.mockImplementation(async (_path, input) =>
    input.action === 'discover-calendars'
      ? {
          providers: [{ provider: 'system-calendar', state: 'ready' }],
          calendars: [
            { reference, title: '工作', accountLabel: '系统账号', enabled: false },
            {
              reference: { ...reference, calendarId: 'private' },
              title: '私人',
              accountLabel: '系统账号',
              enabled: false,
              sourceId: 'disabled-source'
            }
          ]
        }
      : { results: [{ reference, error: '连接失败' }] }
  );
  const refresh = vi.fn(async () => {});
  render(
    <CalendarDiscoveryDialog
      onClose={() => {}}
      onConnected={refresh}
      onConnectProvider={() => {}}
      assertActive={() => {}}
    />
  );
  const boxes = await screen.findAllByRole('checkbox');
  expect((boxes[0] as HTMLInputElement).checked).toBe(true);
  expect((boxes[1] as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '连接所选（1）' }));
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-calendars',
      calendars: [reference]
    })
  );
  expect((await screen.findByRole('alert')).textContent).toContain('1 本连接失败');
  expect(refresh).toHaveBeenCalledOnce();
});
it('requires an explicit action for system permission and shows unconfigured accounts honestly', async () => {
  command.mockResolvedValue({
    calendars: [],
    providers: [
      { provider: 'system-calendar', state: 'authorize' },
      { provider: 'google', state: 'configure' },
      { provider: 'feishu', state: 'authorize' },
      { provider: 'wecom', state: 'authorize' }
    ]
  });
  const connect = vi.fn();
  render(
    <CalendarDiscoveryDialog
      onClose={() => {}}
      onConnected={async () => {}}
      onConnectProvider={connect}
      assertActive={() => {}}
    />
  );
  await screen.findByRole('button', { name: '授权系统日历' });
  expect(command).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '配置连接' })).toBeNull();
  expect(screen.getByText('暂不可用')).toBeTruthy();
  expect(screen.getByText('网页授权暂不可用')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '连接账号' }));
  expect(connect).toHaveBeenCalledExactlyOnceWith('feishu');
  fireEvent.click(screen.getByRole('button', { name: '授权系统日历' }));
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/meeting-agenda', { action: 'authorize-calendar' })
  );
});
