import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AgendaHandoff from '../../../../packages/plugins/src/builtin/meeting-agenda/client/handoff';

const mocks = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: mocks.get, apiCommand: mocks.command }));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockResolvedValue({
    event: {
      id: 'event-id',
      title: '项目例会',
      joinUrl: 'https://meeting.tencent.com/s/example',
      status: 'scheduled'
    },
    nativeLaunch: true
  });
  mocks.command.mockResolvedValue({ launch: 'requested' });
});
const captured = vi.fn();
const meeting = () => ({
  start: vi.fn(async (options?: { beforeCapture?: () => Promise<void> }) => {
    await options?.beforeCapture?.();
    captured();
  }),
  audioSource: 'microphone' as const,
  setOpen: vi.fn(),
  recording: false,
  busy: false,
  startError: ''
});
it('starts the shared recorder only after native launch acknowledgement', async () => {
  const owner = meeting();
  captured.mockImplementation(() => expect(mocks.command).toHaveBeenCalledOnce());
  render(
    <AgendaHandoff
      accountId="account"
      sessionId="session"
      meeting={owner}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '加入并开始录制' }));
  await waitFor(() => expect(captured).toHaveBeenCalledOnce());
  expect(mocks.command).toHaveBeenCalledWith('/api/v1/meeting-agenda', {
    action: 'launch-meeting',
    eventId: 'event-id',
    sessionId: 'session'
  });
  expect(screen.getByRole('status').textContent).toContain('尚未开始录制');
  expect(screen.getByText('仅录制麦克风，不含系统音频')).toBeTruthy();
});
it('does not start recording when native launch fails or the plugin has been unloaded', async () => {
  const owner = meeting();
  mocks.command.mockRejectedValue(new Error('宿主不可用'));
  const view = render(
    <AgendaHandoff
      accountId="account"
      sessionId="session"
      meeting={owner}
      assertActive={() => {}}
    />
  );
  fireEvent.click(await screen.findByRole('button', { name: '加入并开始录制' }));
  expect((await screen.findByRole('alert')).textContent).toContain('宿主不可用');
  expect(captured).not.toHaveBeenCalled();
  view.rerender(
    <AgendaHandoff
      accountId="account"
      sessionId="session"
      meeting={owner}
      assertActive={() => {
        throw new Error('插件已停用');
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: '加入并开始录制' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('插件已停用'));
  expect(mocks.command).toHaveBeenCalledOnce();
  expect(captured).not.toHaveBeenCalled();
});

it('renders no handoff for an ordinary session and exposes real read failures with retry', async () => {
  mocks.get.mockRejectedValueOnce(new Error('无权查看此日程'));
  const view = render(
    <AgendaHandoff
      accountId="account"
      sessionId="session"
      meeting={meeting()}
      assertActive={() => {}}
    />
  );
  expect((await screen.findByRole('alert')).textContent).toContain('无权查看此日程');
  mocks.get.mockResolvedValueOnce({ event: null, nativeLaunch: false });
  fireEvent.click(screen.getByRole('button', { name: /^重试$/ }));
  await waitFor(() => expect(view.container.textContent).toBe(''));
  expect(mocks.command).not.toHaveBeenCalled();
});

it('ignores a previous session lookup after switching sessions', async () => {
  let resolveOld!: (value: unknown) => void;
  mocks.get.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  const view = render(
    <AgendaHandoff
      accountId="account"
      sessionId="old"
      meeting={meeting()}
      assertActive={() => {}}
    />
  );
  mocks.get.mockResolvedValueOnce({ event: null, nativeLaunch: false });
  view.rerender(
    <AgendaHandoff
      accountId="account"
      sessionId="new"
      meeting={meeting()}
      assertActive={() => {}}
    />
  );
  await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
  await act(async () => {
    resolveOld({
      event: { id: 'old-event', title: '旧会议', joinUrl: 'https://meeting.tencent.com/s/example' },
      nativeLaunch: true
    });
  });
  await waitFor(() => expect(view.container.textContent).toBe(''));
  expect(screen.queryByText('旧会议')).toBeNull();
});
