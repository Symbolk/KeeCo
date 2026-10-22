import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import Page from '../../../../packages/plugins/src/builtin/meeting-agenda/client/page';

const state = vi.hoisted(() => ({
  snapshot: {} as { sources: object[]; events: object[] },
  command: vi.fn()
}));
vi.mock('@keeco/shared/api/client', () => ({
  apiGet: async (path: string) =>
    path.endsWith('/due')
      ? { events: [] }
      : path.endsWith('/capability')
        ? { available: true, meetingSession: true, nativeLaunch: true }
        : state.snapshot,
  apiCommand: (...args: unknown[]) => state.command(...args)
}));
const event = {
  id: 'event',
  sourceId: 'source',
  title: '产品例会',
  startsAt: null,
  endsAt: null,
  joinUrl: 'https://meeting.tencent.com/s/example',
  status: 'scheduled',
  evidence: 'manual'
};
beforeEach(() => {
  state.command.mockReset();
  state.snapshot = {
    sources: [
      { id: 'source', provider: 'feishu', label: '我的日历', enabled: true, connection: 'manual' }
    ],
    events: [event]
  };
});
it('opens the plugin meeting card from a notification reference without creating or joining anything automatically', async () => {
  const open = vi.fn();
  state.command.mockResolvedValue({ sessionId: 'native-session' });
  render(<Page embedded assertActive={() => {}} onOpenSession={open} focusEventId="event" />);
  expect(await screen.findByRole('dialog', { name: '产品例会' })).toBeTruthy();
  expect(state.command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '进入会议会话' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith('native-session'));
  expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
    action: 'prepare-meeting',
    eventId: 'event'
  });
});
it('uses fresh plugin data to disable a cancelled notification target and rejects an unknown reference', async () => {
  state.snapshot.events = [{ ...event, status: 'cancelled' }];
  const view = render(
    <Page embedded assertActive={() => {}} onOpenSession={() => {}} focusEventId="event" />
  );
  await screen.findByRole('dialog', { name: '产品例会' });
  expect(screen.getByRole('button', { name: '进入会议会话' }).hasAttribute('disabled')).toBe(true);
  expect(screen.queryByRole('link', { name: '打开会议' })).toBeNull();
  view.unmount();
  render(
    <Page embedded assertActive={() => {}} onOpenSession={() => {}} focusEventId="not-owned" />
  );
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('日程已不可用'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.command).not.toHaveBeenCalled();
});

it('shows one cross-source card and opens its existing shared session from either notification reference', async () => {
  const open = vi.fn();
  state.snapshot.sources.push({
    id: 'second-source',
    provider: 'outlook',
    label: 'Outlook',
    enabled: true,
    connection: 'connected'
  });
  const occurrence = { ...event, startsAt: '2026-10-22T04:03:00Z', endsAt: '2026-10-22T05:00:00Z' };
  state.snapshot.events = [
    { ...occurrence, meetingBinding: { sessionId: 'existing-session', state: 'ready' } },
    { ...occurrence, id: 'second-event', sourceId: 'second-source' }
  ];
  render(
    <Page embedded assertActive={() => {}} onOpenSession={open} focusEventId="second-event" />
  );
  await screen.findByRole('dialog', { name: '产品例会' });
  expect(document.querySelectorAll('.meeting-agenda-card')).toHaveLength(1);
  expect(screen.getByText(/飞书 · Outlook/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '进入会议会话' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith('existing-session'));
  expect(state.command).not.toHaveBeenCalled();
});

it('separates an updated source without hiding the original meeting history', async () => {
  state.snapshot.sources.push({
    id: 'second-source',
    provider: 'outlook',
    label: 'Outlook',
    enabled: true,
    connection: 'connected'
  });
  const occurrence = { ...event, startsAt: '2026-10-22T04:03:00Z', endsAt: '2026-10-22T05:00:00Z' };
  state.snapshot.events = [
    { ...occurrence, meetingBinding: { sessionId: 'existing-session', state: 'ready' } },
    {
      ...occurrence,
      id: 'second-event',
      sourceId: 'second-source',
      startsAt: '2026-10-22T04:05:00Z'
    }
  ];
  render(<Page embedded assertActive={() => {}} onOpenSession={() => {}} />);
  await waitFor(() => expect(document.querySelectorAll('.meeting-agenda-card')).toHaveLength(2));
});

it('keeps an open notification tied to its requested source when that source moves', async () => {
  const open = vi.fn();
  state.command.mockResolvedValue({ sessionId: 'rescheduled-session' });
  state.snapshot.sources.push({
    id: 'second-source',
    provider: 'outlook',
    label: 'Outlook',
    enabled: true,
    connection: 'connected'
  });
  const occurrence = { ...event, startsAt: '2026-10-22T04:03:00Z', endsAt: '2026-10-22T05:00:00Z' };
  state.snapshot.events = [
    { ...occurrence, meetingBinding: { sessionId: 'existing-session', state: 'ready' } },
    { ...occurrence, id: 'second-event', sourceId: 'second-source' }
  ];
  render(
    <Page embedded assertActive={() => {}} onOpenSession={open} focusEventId="second-event" />
  );
  await screen.findByRole('dialog', { name: '产品例会' });
  state.snapshot = {
    ...state.snapshot,
    events: [
      state.snapshot.events[0]!,
      {
        ...occurrence,
        id: 'second-event',
        sourceId: 'second-source',
        startsAt: '2026-10-22T04:05:00Z'
      }
    ]
  };
  fireEvent.click(screen.getByRole('button', { name: '刷新' }));
  await waitFor(() => expect(document.querySelectorAll('.meeting-agenda-card')).toHaveLength(2));
  fireEvent.click(screen.getByRole('button', { name: '进入会议会话' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith('rescheduled-session'));
  expect(state.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
    action: 'prepare-meeting',
    eventId: 'second-event'
  });
});
