import { Context } from '@keeco/cordis';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HomeWelcome } from '../desktop/HomeWelcome';
import { i18n } from '../../shared/i18n';
import { UISurfaceProvider, UISurfaceRegistry } from '../../shared/pluginUI/index';
import { readHomeFavorites } from '../../shared/systemAppearance/homeFavorites';
import { homeRecentScope, recordHomeUsage } from '../../shared/systemAppearance/homeRecentUsage';
import { PluginHomeFavoriteButton } from './PluginHomeFavorite';

const apiGet = vi.hoisted(() => vi.fn());
const owner = {
  kind: 'local-owner' as const,
  ownerId: 'owner',
  id: 'local-user',
  name: '',
  email: '',
  roles: []
};
const recentScope = homeRecentScope(owner);
vi.mock('@keeco/shared/api/client', async (original) => ({
  ...(await original<object>()),
  apiGet
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: owner
  })
}));
beforeEach(() => {
  apiGet.mockResolvedValue({ packages: [] });
});
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('zh-CN');
  localStorage.clear();
  vi.restoreAllMocks();
});

function renderHome(content: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{content}</MemoryRouter>
    </QueryClientProvider>
  );
}

function setup(registry?: UISurfaceRegistry) {
  const content = (
    <>
      <PluginHomeFavoriteButton
        packageKey="@keeco/plugins/example"
        name="示例插件"
        hostKey="example"
        installationIds={['install-1']}
      />
      <PluginHomeFavoriteButton
        packageKey="@keeco/plugins/whiteboard"
        name="白板"
        hostKey="whiteboard"
      />
      <HomeWelcome />
    </>
  );
  return renderHome(
    registry ? <UISurfaceProvider value={registry}>{content}</UISurfaceProvider> : content
  );
}

it('keeps plugin favorites independent of recent use', () => {
  setup();
  expect(screen.getByRole('region', { name: '推荐应用' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收藏示例插件' }));
  expect(readHomeFavorites('owner')).toEqual([
    {
      packageKey: '@keeco/plugins/example',
      name: '示例插件',
      href: '/market/plugins?plugin=%40keeco%2Fplugins%2Fexample',
      hostKey: 'example',
      installationIds: ['install-1']
    }
  ]);
  expect(screen.getByRole('region', { name: '推荐应用' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '最近常用' })).toBeNull();
  expect(screen.queryByRole('link', { name: '示例插件' })).toBeNull();
  expect(
    screen.getByRole('button', { name: '取消收藏示例插件' }).getAttribute('aria-pressed')
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '取消收藏示例插件' }));
  expect(readHomeFavorites('owner')).toEqual([]);
  expect(screen.getByRole('region', { name: '推荐应用' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '今天，想做点什么？' })).toBeTruthy();
});

it('opens a recently used host application at its own page', () => {
  recordHomeUsage(recentScope, [{ kind: 'application', id: 'whiteboard' }]);
  setup();
  expect(
    within(screen.getByRole('navigation', { name: '首页快捷入口' }))
      .getByRole('link', { name: '白板' })
      .getAttribute('href')
  ).toBe('/whiteboards');
});

it('uses current catalog names for recent plugins across interface languages', async () => {
  apiGet.mockResolvedValue({
    packages: [{ packageKey: 'user/ruoyi', name: { 'zh-CN': '若依', en: 'Ruoyi' }, components: [] }]
  });
  const packages = [
    {
      kind: 'plugin' as const,
      packageKey: '@keeco/plugins/linkee-community',
      name: 'Linkee Community'
    },
    { kind: 'plugin' as const, packageKey: 'user/ruoyi', name: 'Ruoyi' }
  ];
  recordHomeUsage(recentScope, packages);
  renderHome(
    <>
      <PluginHomeFavoriteButton
        packageKey="user/localized"
        name="示例插件"
        nameZh="示例插件"
        nameEn="Example plugin"
      />
      <HomeWelcome />
    </>
  );
  const nav = screen.getByRole('navigation', { name: '首页快捷入口' });
  expect(within(nav).getByRole('link', { name: '灵玑社区' }).getAttribute('href')).toBe(
    '/market/plugins?plugin=%40keeco%2Fplugins%2Flinkee-community'
  );
  expect((await within(nav).findByRole('link', { name: '若依' })).getAttribute('href')).toBe(
    '/market/plugins?plugin=user%2Fruoyi'
  );
  expect(apiGet).toHaveBeenCalledWith('/api/v1/standard-plugins/packages', expect.anything());
  fireEvent.click(screen.getByRole('button', { name: '收藏示例插件' }));
  const saved = readHomeFavorites('owner');
  await act(() => i18n.changeLanguage('en-US'));
  expect(within(nav).getByRole('link', { name: 'Linkee Community' })).toBeTruthy();
  expect(within(nav).queryByRole('link', { name: 'Example plugin' })).toBeNull();
  expect(within(nav).getByRole('link', { name: 'Ruoyi' })).toBeTruthy();
  expect(readHomeFavorites('owner')).toEqual(saved);
});

it('keeps the previous favorite when saving fails', () => {
  setup();
  fireEvent.click(screen.getByRole('button', { name: '收藏示例插件' }));
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  fireEvent.click(screen.getByRole('button', { name: '收藏白板' }));
  expect(screen.getByRole('alert').textContent).toBe('收藏保存失败，请重试。');
  expect(readHomeFavorites('owner').map((item) => item.packageKey)).toEqual([
    '@keeco/plugins/example'
  ]);
  expect(screen.queryByRole('link', { name: '白板' })).toBeNull();
});

it('keeps favorited plugin panels outside the shortcut list', async () => {
  const root = new Context();
  const registry = new UISurfaceRegistry(root);
  const fiber = registry
    .scope(root, {
      bundledPluginKey: 'keeco.example',
      moduleId: 'example',
      version: '1.0.0',
      generation: 'first'
    })
    .plugin({
      apply(ctx) {
        ctx.slots.register(
          { name: 'home.panel', id: 'example.tasks', presentation: { title: '示例任务' } },
          async () => () => <p>示例任务内容</p>
        );
      }
    });
  await fiber;
  try {
    setup(registry);
    fireEvent.click(screen.getByRole('button', { name: '收藏示例插件' }));
    expect(screen.queryByRole('link', { name: '示例插件' })).toBeNull();
    const panel = await screen.findByRole('region', { name: '示例任务' });
    expect(screen.getByRole('region', { name: '推荐应用' }).contains(panel)).toBe(false);
    expect(panel.querySelector('h2')?.textContent).toBe('示例任务');
    expect(await within(panel).findByText('示例任务内容')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消收藏示例插件' }));
    expect(screen.queryByRole('region', { name: '示例任务' })).toBeNull();
  } finally {
    await fiber.dispose();
  }
});
