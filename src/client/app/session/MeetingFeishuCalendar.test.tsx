import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FeishuCalendarDialog } from '../../../../packages/plugins/src/modules/meeting-agenda/client/feishu';
import { CalendarConnectionDialog } from '../../../../packages/plugins/src/modules/meeting-agenda/client/calendar-connection';
import { agendaTimeLabel } from '../../../../packages/plugins/src/modules/meeting-agenda/client/time';
import type { AgendaEvent } from '@keeco/contracts';

const state = vi.hoisted(() => ({
  get: vi.fn(),
  command: vi.fn(),
  configured: false,
  phase: 'idle'
}));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: state.get, apiCommand: state.command }));
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'open').mockReturnValue(null);
  state.configured = false;
  state.phase = 'idle';
  state.get.mockImplementation(async (path: string) =>
    path.endsWith('/calendars')
      ? { calendars: [{ id: 'external-calendar', title: '工作日历' }] }
      : {
          configured: state.configured,
          application: { clientId: 'cli_isolatedtest', managed: false },
          phase: state.phase,
          redirectUri: 'http://127.0.0.1:4310/integrations/meeting-agenda/feishu/callback',
          connections:
            state.phase === 'complete'
              ? [{ id: 'server-issued-connection', label: '我的飞书', status: 'active' }]
              : []
        }
  );
  state.command.mockImplementation(async (_path, input) => {
    if (input.action === 'configure') state.configured = true;
    if (input.action === 'authorize') {
      state.phase = 'pending';
      return {
        authorizeUrl: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize?state=test-state'
      };
    }
    return {};
  });
});

it('returns to central discovery after a new authorization without requiring individual calendar setup', async () => {
  state.configured = true;
  state.phase = 'complete';
  state.command.mockImplementation(async () => ({
    authorizeUrl: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize?state=current-attempt'
  }));
  const close = vi.fn();
  render(
    <CalendarConnectionDialog
      provider="feishu"
      open
      returnAfterAuthorization
      onClose={close}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  await screen.findByRole('button', { name: '授权飞书' });
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '授权飞书' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(state.get.mock.calls.some(([path]) => String(path).endsWith('/calendars'))).toBe(false);
});

it('renews an active connection in place when provider permissions or configuration change', async () => {
  state.configured = true;
  state.phase = 'complete';
  render(
    <FeishuCalendarDialog
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  await screen.findByRole('link', { name: '前往飞书授权' });
  expect(state.command).toHaveBeenCalledExactlyOnceWith('/api/v1/connectors/feishu', {
    action: 'authorize',
    connectionId: 'server-issued-connection'
  });
});

it('shows all-day dates without a timezone shift and treats the end date as exclusive', () => {
  const event: AgendaEvent = {
    id: 'server-event',
    sourceId: 'server-source',
    externalId: 'provider-instance',
    title: '假期',
    startsAt: '2026-10-23T00:00:00.000Z',
    endsAt: '2026-10-25T00:00:00.000Z',
    joinUrl: null,
    status: 'scheduled',
    evidence: 'calendar',
    revisionAt: '2026-10-22T00:00:00.000Z',
    observedAt: '2026-10-22T00:00:00.000Z',
    dismissedUntil: null,
    allDay: true,
    calendarDates: { start: '2026-10-23', end: '2026-10-25' }
  };
  expect(agendaTimeLabel(event)).toBe('2026-10-23 — 2026-10-24 · 全天');
  expect(
    agendaTimeLabel({ ...event, calendarDates: { start: '2026-10-23', end: '2026-10-24' } })
  ).toBe('2026-10-23 · 全天');
});
it('saves the test application only through the connector and retains input on failure', async () => {
  state.command.mockRejectedValueOnce(new Error('保存失败'));
  render(
    <FeishuCalendarDialog
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  const dialog = await screen.findByRole('dialog', { name: '飞书日历' });
  fireEvent.click(await within(dialog).findByRole('button', { name: '手动应用配置' }));
  const id = await within(dialog).findByLabelText('App ID');
  const secret = within(dialog).getByLabelText('App Secret') as HTMLInputElement;
  expect(secret.type).toBe('password');
  fireEvent.change(id, { target: { value: 'cli_isolatedtest' } });
  fireEvent.change(secret, { target: { value: 'isolated-secret' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存应用配置' }));
  await within(dialog).findByText('保存失败');
  expect(secret.value).toBe('isolated-secret');
  fireEvent.click(within(dialog).getByRole('button', { name: '保存应用配置' }));
  await within(dialog).findByRole('button', { name: '授权飞书' });
  expect(state.command).toHaveBeenLastCalledWith('/api/v1/connectors/feishu', {
    action: 'configure',
    clientId: 'cli_isolatedtest',
    clientSecret: 'isolated-secret'
  });
  expect(within(dialog).queryByLabelText('App Secret')).toBeNull();
});
it('offers external consent with no app configuration form', async () => {
  state.configured = true;
  render(
    <FeishuCalendarDialog
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '授权飞书' }));
  const link = await screen.findByRole('link', { name: '前往飞书授权' });
  expect(link.getAttribute('href')).toMatch(/^https:\/\/accounts.feishu.cn\//);
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(screen.queryByLabelText('App Secret')).toBeNull();
  expect(state.command).toHaveBeenCalledExactlyOnceWith('/api/v1/connectors/feishu', {
    action: 'authorize'
  });
});
it('selects the provider calendar and delegates persistence to the native API', async () => {
  state.configured = true;
  state.phase = 'complete';
  const connected = vi.fn(async () => {}),
    close = vi.fn();
  render(
    <FeishuCalendarDialog open onClose={close} onConnected={connected} assertActive={() => {}} />
  );
  fireEvent.click(await screen.findByRole('button', { name: '选择日历' }));
  expect(await screen.findByText('工作日历')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '同步' }));
  await waitFor(() =>
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-feishu-calendar',
      connectionId: 'server-issued-connection',
      calendarId: 'external-calendar'
    })
  );
  await waitFor(() => expect(connected).toHaveBeenCalledOnce());
  expect(close).toHaveBeenCalledOnce();
});

it('keeps the selected calendar available after sync failure and retries without authorization', async () => {
  state.configured = true;
  state.phase = 'complete';
  state.command.mockRejectedValueOnce(new Error('同步失败'));
  const close = vi.fn(),
    connected = vi.fn(async () => {});
  render(
    <FeishuCalendarDialog open onClose={close} onConnected={connected} assertActive={() => {}} />
  );
  fireEvent.click(await screen.findByRole('button', { name: '选择日历' }));
  fireEvent.click(await screen.findByRole('button', { name: '同步' }));
  await screen.findByText('同步失败');
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByText('工作日历')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '同步' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(state.command.mock.calls.every(([path]) => path === '/api/v1/meeting-agenda')).toBe(true);
});

it('allows a credential update without exposing the saved secret and clears unsaved input on cancel', async () => {
  state.configured = true;
  render(
    <FeishuCalendarDialog
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '手动应用配置' }));
  expect((screen.getByLabelText('App ID') as HTMLInputElement).value).toBe('cli_isolatedtest');
  expect((screen.getByLabelText('App Secret') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('App Secret'), {
    target: { value: 'unsaved-test-secret' }
  });
  fireEvent.click(screen.getByRole('button', { name: /^取消$/ }));
  fireEvent.click(screen.getByRole('button', { name: '手动应用配置' }));
  expect((screen.getByLabelText('App Secret') as HTMLInputElement).value).toBe('');
  expect(state.command).not.toHaveBeenCalled();
});

it('starts with webpage authorization for an unconfigured application and cancels from the dialog', async () => {
  state.command.mockImplementation(async (_path, input) => {
    if (input.action === 'cancel') {
      state.phase = 'idle';
      return {};
    }
    state.phase = 'pending';
    return { authorizeUrl: 'https://open.feishu.cn/page/cli?user_code=application-code' };
  });
  const close = vi.fn();
  render(
    <FeishuCalendarDialog
      open
      onClose={close}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '授权飞书' }));
  expect(screen.queryByLabelText('App ID')).toBeNull();
  expect(screen.queryByLabelText('App Secret')).toBeNull();
  const link = await screen.findByRole('link', { name: '前往飞书授权' });
  expect(link.getAttribute('href')).toBe(
    'https://open.feishu.cn/page/cli?user_code=application-code'
  );
  expect(window.open).toHaveBeenCalledWith(
    link.getAttribute('href'),
    '_blank',
    'noopener,noreferrer'
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(state.command).toHaveBeenLastCalledWith('/api/v1/connectors/feishu', { action: 'cancel' });
});

it('rejects external authorization URLs and lets a failed initial status load retry', async () => {
  state.get.mockRejectedValueOnce(new Error('network'));
  state.command.mockResolvedValue({ authorizeUrl: 'https://evil.test/authorize' });
  render(
    <FeishuCalendarDialog
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  fireEvent.click(await screen.findByRole('button', { name: '授权飞书' }));
  await screen.findByText('飞书授权地址无效');
  expect(screen.queryByRole('link', { name: '前往飞书授权' })).toBeNull();
  expect(window.open).not.toHaveBeenCalledWith(
    'https://evil.test/authorize',
    expect.anything(),
    expect.anything()
  );
});
