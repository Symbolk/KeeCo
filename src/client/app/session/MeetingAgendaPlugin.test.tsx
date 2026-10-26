import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  createMeetingAgendaUI,
  useMeetingAgendaProject,
  MeetingAgendaNavigation,
  MeetingAgendaHandoff,
  MeetingAgendaSurface,
  MeetingAgendaProjectSurface
} from '@keeco/plugins/builtin/meeting-agenda/client';

const state = vi.hoisted(() => ({
  accountId: 'account-one',
  unavailableFeatures: [] as string[],
  get: vi.fn(),
  command: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    user: { accountId: state.accountId, unavailableFeatures: state.unavailableFeatures }
  })
}));
vi.mock('@keeco/shared/api/client', () => ({
  apiGet: (...args: unknown[]) => state.get(...args),
  apiCommand: (...args: unknown[]) => state.command(...args)
}));
afterEach(() => {
  state.get.mockReset();
  state.command.mockReset();
  state.unavailableFeatures = [];
  state.accountId = 'account-one';
});

it('revokes live UI bindings and notifies mounted surfaces when the Cordis plugin is unloaded', async () => {
  const runtime = await createMeetingAgendaUI();
  const update = vi.fn();
  const unsubscribe = runtime.registry.subscribe(update);
  expect(runtime.registry.snapshot()).toBe(true);
  runtime.registry.assertActive();
  await runtime.dispose();
  expect(runtime.registry.snapshot()).toBe(false);
  expect(update).toHaveBeenCalledOnce();
  expect(() => runtime.registry.assertActive()).toThrow('日程插件已停用');
  unsubscribe();
});

it('does not expose unavailable plugin navigation or reuse a prior account availability result', async () => {
  state.get.mockImplementation(async (path: string) =>
    path.endsWith('/project') ? { projectId: null } : { available: true }
  );
  const view = render(
    <MemoryRouter>
      <MeetingAgendaNavigation />
    </MemoryRouter>
  );
  expect((await screen.findByRole('link', { name: '日程' })).getAttribute('href')).toBe(
    '/session/agenda'
  );
  let resolve: (value: { available: boolean }) => void = () => {};
  state.get.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  state.accountId = 'account-two';
  view.rerender(
    <MemoryRouter>
      <MeetingAgendaNavigation />
    </MemoryRouter>
  );
  expect(screen.queryByRole('link', { name: '日程' })).toBeNull();
  await act(async () => resolve({ available: false }));
  await waitFor(() => expect(state.get).toHaveBeenCalledTimes(4));
  expect(screen.queryByRole('link', { name: '日程' })).toBeNull();
});

it('contributes only to the backend-bound project and does not reuse a prior account binding', async () => {
  state.get.mockResolvedValue({ projectId: 'owned-project' });
  const view = renderHook(({ id, account }) => useMeetingAgendaProject(id, account), {
    initialProps: { id: 'other-project', account: 'account-one' }
  });
  await waitFor(() => expect(state.get).toHaveBeenCalledOnce());
  expect(view.result.current).toBeUndefined();
  view.rerender({ id: 'owned-project', account: 'account-one' });
  await waitFor(() => expect(view.result.current?.key).toBe('agenda'));
  state.get.mockResolvedValue({ projectId: null });
  view.rerender({ id: 'owned-project', account: 'account-two' });
  expect(view.result.current).toBeUndefined();
  await waitFor(() => expect(state.get).toHaveBeenCalledTimes(3));
  expect(view.result.current).toBeUndefined();
});

it('hides the discovery shortcut once the native project exists', async () => {
  state.get.mockImplementation(async (path: string) =>
    path.endsWith('/project') ? { projectId: 'owned-project' } : { available: true }
  );
  render(
    <MemoryRouter>
      <MeetingAgendaNavigation />
    </MemoryRouter>
  );
  await waitFor(() => expect(state.get).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('link', { name: '日程' })).toBeNull();
});

const meeting = {
  start: vi.fn(async () => {}),
  audioSource: 'microphone' as const,
  setOpen: vi.fn(),
  recording: false,
  busy: false,
  startError: ''
};

it('does not query or mount agenda contributions when the host has no agenda owner', async () => {
  state.unavailableFeatures = ['meetingAgenda'];
  const view = render(
    <MemoryRouter>
      <MeetingAgendaNavigation />
      <MeetingAgendaHandoff accountId="account-one" sessionId="session-one" meeting={meeting} />
      <MeetingAgendaProjectSurface />
      <MeetingAgendaSurface />
    </MemoryRouter>
  );
  const hook = renderHook(() => useMeetingAgendaProject('owned-project', 'account-one'));
  await act(async () => {});
  expect(state.get).not.toHaveBeenCalled();
  expect(state.command).not.toHaveBeenCalled();
  expect(hook.result.current).toBeUndefined();
  expect(view.container.textContent).toBe('当前设备不支持日程。');
});

it('preserves a real failure from an installed agenda owner', async () => {
  state.get.mockRejectedValue(new Error('日程来源访问被拒绝'));
  render(
    <MemoryRouter>
      <MeetingAgendaHandoff accountId="account-one" sessionId="session-one" meeting={meeting} />
    </MemoryRouter>
  );
  expect((await screen.findByRole('alert')).textContent).toContain('日程来源访问被拒绝');
  expect(state.get).toHaveBeenCalledWith('/api/v1/meeting-agenda/sessions/session-one');
});
