import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { FeishuCalendarDialog } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/feishu';
import { CalendarConnectionDialog } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/calendar-connection';
import { agendaTimeLabel } from '../../../../packages/plugins/src/builtin/meeting-agenda/client/time';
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
  state.configured = false;
  state.phase = 'idle';
  state.get.mockImplementation(async (path: string) =>
    path.endsWith('/calendars')
      ? { calendars: [{ id: 'external-calendar', title: '工作日历' }] }
      : {
          configured: state.configured,
          phase: state.phase,
          redirectUri: 'http://127.0.0.1:4310/integrations/meeting-agenda/feishu/callback',
          connections:
            state.phase === 'complete'
              ? [{ id: 'server-issued-connection', label: '我的飞书', status: 'active' }]
              : []
        }
  );
  state.command.mockImplementation(async (_path, input) => {
    if (input.action === 'configure-feishu') state.configured = true;
    if (input.action === 'authorize-feishu') {
      state.phase = 'pending';
      return {
        authorizeUrl: 'https://open.feishu.cn/open-apis/authen/v1/authorize?state=test-state'
      };
    }
    return {};
  });
});

it('uses the same plugin dialog for Google calendar selection', async () => {
  state.configured = true;
  state.phase = 'complete';
  const connected = vi.fn(async () => {});
  render(
    <CalendarConnectionDialog
      provider="google"
      open
      onClose={() => {}}
      onConnected={connected}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '选择日历' }));
  await screen.findByText('工作日历');
  expect(state.get).toHaveBeenCalledWith('/api/v1/meeting-agenda/google/calendars', {
    query: { connectionId: 'server-issued-connection' }
  });
  fireEvent.click(screen.getByRole('button', { name: '同步' }));
  await waitFor(() =>
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-google-calendar',
      connectionId: 'server-issued-connection',
      calendarId: 'external-calendar'
    })
  );
  await waitFor(() => expect(connected).toHaveBeenCalledOnce());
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
  expect(state.command).toHaveBeenCalledExactlyOnceWith('/api/v1/meeting-agenda', {
    action: 'authorize-feishu',
    connectionId: 'server-issued-connection'
  });
});

it('uses the same plugin dialog for DingTalk calendar selection', async () => {
  state.configured = true;
  state.phase = 'complete';
  const connected = vi.fn(async () => {});
  render(
    <CalendarConnectionDialog
      provider="dingtalk"
      open
      onClose={() => {}}
      onConnected={connected}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '选择日历' }));
  await screen.findByText('工作日历');
  expect(state.get).toHaveBeenCalledWith('/api/v1/meeting-agenda/dingtalk/calendars', {
    query: { connectionId: 'server-issued-connection' }
  });
  fireEvent.click(screen.getByRole('button', { name: '同步' }));
  await waitFor(() =>
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-dingtalk-calendar',
      connectionId: 'server-issued-connection',
      calendarId: 'external-calendar'
    })
  );
  await waitFor(() => expect(connected).toHaveBeenCalledOnce());
});

it('uses the same plugin dialog for Outlook calendar selection', async () => {
  state.configured = true;
  state.phase = 'complete';
  const connected = vi.fn(async () => {});
  render(
    <CalendarConnectionDialog
      provider="outlook"
      open
      onClose={() => {}}
      onConnected={connected}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '选择日历' }));
  await screen.findByText('工作日历');
  expect(state.get).toHaveBeenCalledWith('/api/v1/meeting-agenda/outlook/calendars', {
    query: { connectionId: 'server-issued-connection' }
  });
  fireEvent.click(screen.getByRole('button', { name: '同步' }));
  await waitFor(() =>
    expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
      action: 'connect-outlook-calendar',
      connectionId: 'server-issued-connection',
      calendarId: 'external-calendar'
    })
  );
  await waitFor(() => expect(connected).toHaveBeenCalledOnce());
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
  expect(agendaTimeLabel(event)).toBe('10月23日 — 10月24日 · 全天');
  expect(
    agendaTimeLabel({ ...event, calendarDates: { start: '2026-10-23', end: '2026-10-24' } })
  ).toBe('10月23日 · 全天');
});
it('keeps app-secret input local to configuration, uses explicit external consent and clears the field', async () => {
  render(
    <FeishuCalendarDialog
      open
      onClose={() => {}}
      onConnected={async () => {}}
      assertActive={() => {}}
    />
  );
  const dialog = await screen.findByRole('dialog', { name: '飞书日历' });
  fireEvent.change(await within(dialog).findByLabelText('飞书 App ID'), {
    target: { value: 'cli_testapp' }
  });
  const secret = within(dialog).getByLabelText('飞书 App Secret');
  expect(secret.getAttribute('type')).toBe('password');
  fireEvent.change(secret, { target: { value: 'test-only-secret' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
  fireEvent.click(await within(dialog).findByRole('button', { name: '连接飞书' }));
  const link = await within(dialog).findByRole('link', { name: '前往飞书授权' });
  expect(link.getAttribute('href')).toMatch(/^https:\/\/open.feishu.cn\//);
  expect(link.getAttribute('rel')).toContain('noreferrer');
  expect(link.getAttribute('href')).not.toContain('test-only-secret');
  fireEvent.click(within(dialog).getByRole('button', { name: '应用配置' }));
  expect(
    ((await within(dialog).findByLabelText('飞书 App Secret')) as HTMLInputElement).value
  ).toBe('');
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
