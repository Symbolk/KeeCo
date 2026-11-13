import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ComponentsProvider } from '@keeco/components/basic';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultCompanionSettings, type CompanionSettingsView } from '@keeco/contracts';
import { CompanionSettingsForm } from './CompanionSettings';

const state = vi.hoisted(() => ({ request: vi.fn(), read: vi.fn(), ensure: vi.fn() }));
vi.mock('../session/personalCompanionApi', () => ({
  personalCompanionApi: { read: state.read, ensure: state.ensure }
}));
vi.mock('@keeco/shared/api/client', () => ({
  apiRequest: (...args: unknown[]) => state.request(...args)
}));
vi.mock('@keeco/shared/hooks', () => ({
  useSelfExecutionModels: () => ({ data: [], isLoading: false, isError: false })
}));
let view: CompanionSettingsView;
beforeEach(() => {
  state.ensure.mockReset();
  state.read
    .mockReset()
    .mockResolvedValue({ companion: { sessionId: 'resident-session' }, handoffs: [] });
  view = {
    record: {
      accountId: 'test-owner',
      revision: 0,
      updatedAt: null,
      settings: defaultCompanionSettings()
    },
    runtime: { state: 'disabled', reason: null }
  };
  state.request.mockReset().mockImplementation(
    async (
      _path: string,
      options?: {
        body: { expectedRevision: number; settings: CompanionSettingsView['record']['settings'] };
      }
    ) => {
      if (_path.endsWith('capability-authorizations'))
        return {
          capabilities: [
            { id: 'project.create', title: '创建项目', enabled: true, registered: true }
          ]
        };
      if (options) {
        if (options.body.expectedRevision !== view.record.revision)
          throw new Error('设置已在其他位置修改，请重新读取后再保存。');
        view = {
          ...view,
          record: {
            ...view.record,
            revision: view.record.revision + 1,
            settings: options.body.settings
          }
        };
      }
      return structuredClone(view);
    }
  );
});
afterEach(cleanup);
function setup() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ComponentsProvider theme={{ token: { motion: false } }}>
        <MemoryRouter>
          <CompanionSettingsForm subjectId="test-owner" />
        </MemoryRouter>
      </ComponentsProvider>
    </QueryClientProvider>
  );
}
it('saves through the API and restores on reopening', async () => {
  const ui = setup();
  fireEvent.click(await screen.findByRole('switch', { name: '任务执行' }));
  fireEvent.click(screen.getByRole('switch', { name: '持续推进' }));
  fireEvent.click(screen.getByRole('switch', { name: '应用内通知' }));
  fireEvent.click(screen.getByRole('switch', { name: '暂停提醒' }));
  fireEvent.click(screen.getByRole('switch', { name: '免打扰' }));
  fireEvent.change(screen.getByLabelText('免打扰开始'), { target: { value: '21:30' } });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '委托工具' }));
  fireEvent.click(await screen.findByText('创建项目'));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByText('已保存');
  expect(view.record.settings.enabled).toBe(true);
  expect(view.record.settings.continuous).toBe(true);
  expect(view.record.settings.notifications.paused).toBe(true);
  expect(view.record.settings.notifications.channels).toEqual(['in-app']);
  expect(view.record.settings.notifications.quietHours?.start).toBe('21:30');
  expect(view.record.settings.delegatedTools).toEqual(['project.create']);
  expect(view.record.revision).toBe(1);
  ui.unmount();
  setup();
  expect(
    (await screen.findByRole('switch', { name: '任务执行' })).getAttribute('aria-checked')
  ).toBe('true');
  expect(screen.getByRole('switch', { name: '持续推进' }).getAttribute('aria-checked')).toBe(
    'true'
  );
  expect(screen.getByRole('link', { name: '打开会话' }).getAttribute('href')).toBe(
    '/session/resident-session'
  );
});
it('keeps edits after a conflict and only discards them on explicit reload', async () => {
  setup();
  fireEvent.click(await screen.findByRole('switch', { name: '任务执行' }));
  view.record.revision = 1;
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByText('设置已在其他位置修改，请重新读取后再保存。');
  expect(screen.queryByText('已保存')).toBeNull();
  expect(screen.getByRole('switch', { name: '任务执行' }).getAttribute('aria-checked')).toBe(
    'true'
  );
  fireEvent.click(screen.getByRole('button', { name: '放弃修改并重新读取' }));
  await waitFor(() =>
    expect(screen.getByRole('switch', { name: '任务执行' }).getAttribute('aria-checked')).toBe(
      'false'
    )
  );
});
it('does not expose activation when the host has no execution consumer', async () => {
  view.runtime = { state: 'unavailable', reason: 'companion_runtime_not_connected' };
  setup();
  expect((await screen.findByRole('switch', { name: '任务执行' })).hasAttribute('disabled')).toBe(
    true
  );
});

it('saves system notifications only when the backend advertises a real host consumer', async () => {
  view.notificationChannels = ['in-app', 'system'];
  setup();
  const toggle = await screen.findByRole('switch', { name: '系统通知' });
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await screen.findByText('已保存');
  expect(view.record.settings.notifications.channels).toEqual(['in-app', 'system']);
});

it('shows a native delivery failure without claiming notification success', async () => {
  view.notificationChannels = ['in-app', 'system'];
  view.systemNotificationFailed = true;
  setup();
  expect(await screen.findByText('系统未确认显示通知，请检查系统通知权限。')).toBeTruthy();
});

it('reads legacy goals without creating a session when none exists', async () => {
  state.read.mockResolvedValue({ companion: null, handoffs: [] });
  setup();
  await screen.findByRole('switch', { name: '任务执行' });
  expect(screen.queryByRole('link', { name: '打开会话' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '持续目标' }));
  await screen.findByText('暂无持续目标');
  expect(state.ensure).not.toHaveBeenCalled();
});
it('retries the history lookup without creating a new resident session', async () => {
  state.read.mockRejectedValueOnce(new Error('offline'));
  setup();
  await screen.findByText('会话读取失败');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect((await screen.findByRole('link', { name: '打开会话' })).getAttribute('href')).toBe(
    '/session/resident-session'
  );
  expect(state.ensure).not.toHaveBeenCalled();
});
