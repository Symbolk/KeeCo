import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  createMeetingAgendaUI,
  useMeetingAgendaProject,
  MeetingAgendaNavigation
} from '@keeco/plugins/builtin/meeting-agenda/client';

const state = vi.hoisted(() => ({ accountId: 'account-one', get: vi.fn() }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: state.accountId } })
}));
vi.mock('@keeco/shared/api/client', () => ({ apiGet: (...args: unknown[]) => state.get(...args) }));
afterEach(() => {
  state.get.mockReset();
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
