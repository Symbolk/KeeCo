import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App, ComponentsProvider } from '@keeco/components/basic';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SettingsCenter } from './SettingsCenter';
import MemoryPage from '../pages/memory/MemoryPage';
import { settingsGroups } from './settingsNavigation';

const state = vi.hoisted(() => ({ text: '', save: vi.fn(), mode: 'local' }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { accountId: 'owner' }, status: 'authenticated' })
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
  state.save.mockReset();
});
afterEach(cleanup);

it.each([
  '/market/plugins',
  '/market/plugin',
  '/market/skills',
  '/market/skill',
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
                <Route path="/memory/personal" element={<MemoryPage />} />
                <Route path="*" element={<LocationProbe />} />
              </Routes>
            </SettingsCenter>
          </MemoryRouter>
        </App>
      </ComponentsProvider>
    </QueryClientProvider>
  );
}

it('edits and saves memory within settings and reads the saved value after remount', async () => {
  const view = setup();
  fireEvent.click(await screen.findByRole('button', { name: '编辑记忆' }));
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
  expect(screen.getAllByRole('heading', { level: 1 }).map((el) => el.textContent)).toEqual([
    '记忆'
  ]);
  expect(screen.queryByRole('navigation', { name: '记忆分类' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '团队记忆' }));
  expect(await screen.findByText('尚未加入团队')).toBeTruthy();
});

it('searching settings does not silently replace the open business page or its form', async () => {
  setup();
  await screen.findByRole('button', { name: '编辑记忆' });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索设置' }), {
    target: { value: '知识库' }
  });
  const nav = screen.getByRole('navigation', { name: '设置分类' });
  expect(within(nav).queryByRole('link', { name: '应用商店' })).toBeNull();
  expect(within(nav).getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('heading', { level: 1, name: '记忆' })).toBeTruthy();
  fireEvent.click(within(nav).getByRole('link', { name: '知识库' }));
  expect(await screen.findByLabelText('当前分类地址')).toHaveProperty('textContent', '/knowledge');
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
  await act(async () => fireEvent.click(within(nav).getByRole('link', { name: '设备' })));
  expect(screen.getByLabelText('当前分类地址').textContent).toBe('/profile/devices');
  expect(screen.getByRole('heading', { name: '设备', level: 1 })).toBeTruthy();
});

it('exposes the card directly as the first settings destination', () => {
  setup('/settings');
  const nav = screen.getByRole('navigation', { name: '设置分类' });
  const card = within(nav).getByRole('link', { name: '我的 KeeCo' });
  expect(within(nav).getAllByRole('link')[0]).toBe(card);
  fireEvent.click(card);
  expect(screen.getByLabelText('当前分类地址').textContent).toBe('/profile');
});
