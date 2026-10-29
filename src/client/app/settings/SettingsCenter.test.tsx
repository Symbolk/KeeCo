import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ComponentsProvider } from '@keeco/components/basic';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsCenter } from './SettingsCenter';
import { ResourcesCenter } from '../workspace/ResourcesCenter';
import MemoryPage from '../pages/memory/MemoryPage';
import { settingsGroups } from './settingsNavigation';

const state = vi.hoisted(() => ({ text: '', save: vi.fn(), mode: 'local', compact: false }));
vi.mock('../../shared/hooks/useCompactViewport', () => ({
  useCompactViewport: () => state.compact
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'owner' }, status: 'authenticated' }),
  useAuthChallenge: () => ({ requestLogin: vi.fn() })
}));
vi.mock('../../shared/hooks/useAccountConnection', () => ({
  useAccountConnection: () => ({ data: { mode: state.mode } })
}));
vi.mock('../../shared/api/scopedMemory', () => ({
  scopedMemoryApi: {
    scopes: async () => [{ kind: 'personal', id: 'owner', label: '个人记忆', writable: true }],
    read: async () => ({ memory: { text: state.text }, enabled: true, private: true, revision: 1 }),
    save: async (input: { memory: { text: string } }) => {
      state.save(input);
      state.text = input.memory.text;
      return { revision: 2, replayed: false };
    }
  }
}));
beforeEach(() => {
  state.text = '';
  state.mode = 'local';
  state.compact = false;
  state.save.mockReset();
});
afterEach(cleanup);

it.each([
  '/market/plugins',
  '/market/plugin',
  '/market/skills',
  '/market/skill',
  '/market/agents',
  '/market/models',
  '/market/workflows',
  '/profile/connections',
  '/authorizations'
])('opens %s without the settings frame', (path) => {
  setup(path);
  expect(screen.queryByRole('navigation', { name: '设置分类' })).toBeNull();
  expect(screen.getByLabelText('当前分类地址').textContent).toBe(path);
});

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="当前分类地址">{location.pathname + location.search}</output>;
}

function setup(initial = '/memory/personal') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ComponentsProvider theme={{ token: { motion: false } }}>
        <App>
          <MemoryRouter initialEntries={[initial]}>
            <SettingsCenter>
              <Routes>
                <Route path="/memory/personal" element={<ResourcesCenter><MemoryPage /></ResourcesCenter>} />
                <Route path="/settings" element={<><input aria-label="设置草稿" /><LocationProbe /></>} />
                <Route path="*" element={<LocationProbe />} />
              </Routes>
            </SettingsCenter>
          </MemoryRouter>
        </App>
      </ComponentsProvider>
    </QueryClientProvider>
  );
}

it('edits memory in resources and reads the saved value after remount', async () => {
  const view = setup();
  fireEvent.click(await screen.findByRole('button', { name: '添加记忆' }));
  const dialog = await screen.findByRole('dialog', { name: '编辑个人记忆' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: '记忆正文' }), {
    target: { value: '保留的长期偏好' }
  });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
  await waitFor(() =>
    expect(state.save).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { kind: 'personal', id: 'owner' },
        memory: { text: '保留的长期偏好' },
        enabled: true,
        private: true
      })
    )
  );
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByText('保留的长期偏好', { selector: 'p' })).toBeTruthy();
  view.unmount();
  setup();
  expect(await screen.findByText('保留的长期偏好', { selector: 'p' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '记忆' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.queryByRole('navigation', { name: '设置分类' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '团队记忆' })).toBeNull();
});

it('searching settings preserves the open form until an explicit destination is chosen', async () => {
  setup('/settings');
  fireEvent.change(screen.getByRole('textbox', { name: '设置草稿' }), { target: { value: '保留输入' } });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), { target: { value: '我的设备' } });
  const nav = screen.getByRole('navigation', { name: '设置分类' });
  expect(within(nav).getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('textbox', { name: '设置草稿' })).toHaveProperty('value', '保留输入');
  fireEvent.click(within(nav).getByRole('link', { name: '我的设备' }));
  expect(await screen.findByLabelText('当前分类地址')).toHaveProperty('textContent', '/profile/devices');
});

it('keeps every existing management destination inside the same settings navigation', async () => {
  state.mode = 'cloud';
  setup('/settings');
  const nav = screen.getByRole('navigation', { name: '设置分类' });
  expect(within(nav).queryByRole('link', { name: 'GenUI' })).toBeNull();
  for (const name of ['插件', '技能', '连接的服务', '授权']) {
    expect(within(nav).queryByRole('link', { name })).toBeNull();
  }
  for (const group of settingsGroups) {
    for (const item of group.items) {
      const link = within(nav).getByRole('link', { name: item.label });
      expect(link.getAttribute('href')).toBe(item.href);
    }
  }
  await act(async () => fireEvent.click(within(nav).getByRole('link', { name: '我的设备' })));
  expect(screen.getByLabelText('当前分类地址').textContent).toBe('/profile/devices');
  expect(screen.getByRole('heading', { name: '我的设备', level: 1 })).toBeTruthy();
});

it('keeps preferences first and exposes account resources directly', () => {
  setup('/settings');
  const nav = screen.getByRole('navigation', { name: '设置分类' });
  const card = within(nav).getByRole('link', { name: '账号与企业资源' });
  expect(within(nav).getAllByRole('link')[0].getAttribute('href')).toBe('/settings');
  fireEvent.click(card);
  expect(screen.getByLabelText('当前分类地址').textContent).toBe('/profile');
});

it('uses the same settings groups on mobile and enters device connections directly', async () => {
  state.compact = true;
  setup('/settings');
  expect(screen.queryByRole('link', { name: '记忆' })).toBeNull();
  expect(screen.queryByRole('link', { name: '插件' })).toBeNull();
  for (const group of settingsGroups) expect(screen.getByRole('region', { name: group.label })).toBeTruthy();
  fireEvent.click(screen.getByRole('link', { name: '我的设备' }));
  expect(await screen.findByLabelText('当前分类地址')).toHaveProperty('textContent', '/profile/devices');
});
