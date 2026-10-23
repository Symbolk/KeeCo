import { createPortal } from 'react-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import {
  createMemoryRouter,
  RouterProvider,
  Link,
  Navigate,
  useLocation,
  useOutletContext,
  type RouteObject
} from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DesktopWorkspace from './DesktopWorkspace';
import SessionLayout, { type SessionLayoutContext } from '../session/SessionLayout';
import { applicationForLocation } from './applications';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';

const state = vi.hoisted(() => ({
  user: {
    id: 'user',
    accountId: 'account',
    tenantId: 'tenant',
    productSurface: 'application' as 'application' | 'web'
  },
  appearance: { style: 'web', compact: false },
  emptyHistory: false
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: state.user }),
  useAuthChallenge: () => ({ requestLogin: vi.fn() })
}));
vi.mock('../session/projectApi', () => ({
  getProjectRecovery: async () => ({
    available: false,
    revision: '',
    entries: [],
    truncated: false
  }),
  listProjects: async () => ({ available: state.emptyHistory, projects: [] })
}));
vi.mock('../session/sessionApi', () => ({
  listSessions: async () => ({
    sessions: state.emptyHistory
      ? []
      : [{ id: 'one', title: '已有会话', updatedAt: '2026-10-16', lifecycle: 'open' }]
  })
}));
vi.mock('../desktop/WorkspaceSearch', () => ({
  WorkspaceSearch: ({
    open,
    onClose,
    initialCategory
  }: {
    open: boolean;
    onClose: () => void;
    initialCategory?: string;
  }) =>
    open ? (
      <div role="dialog" aria-label={initialCategory === 'sessions' ? '搜索会话' : '搜索工作空间'}>
        <button onClick={onClose}>关闭搜索</button>
      </div>
    ) : null
}));
vi.mock('../desktop/DesktopHome', () => ({
  default: ({ unified }: { unified?: boolean }) => (
    <div aria-label="首页内容">
      <label>
        首页草稿
        <input />
      </label>
      <span>{unified ? '统一首页' : '旧桌面'}</span>
    </div>
  )
}));
vi.mock('../../shared/hooks/useCompactViewport', () => ({
  useCompactViewport: () => state.appearance.compact
}));

function Editor({ name }: { name: string }) {
  const [draft, setDraft] = useState('');
  const location = useLocation();
  const host = useDesktopWindow();
  const layout = useOutletContext<SessionLayoutContext | undefined>();
  useEffect(() => {
    host?.setCloseWarning(draft ? '尚未保存' : undefined);
  }, [draft, host]);
  return (
    <div>
      {host?.titlebarElement && createPortal(<h1>{name}工具栏</h1>, host.titlebarElement)}
      <label>
        {name}草稿
        <input value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <output aria-label={`${name}地址`}>{location.pathname + location.search}</output>
      {name === '会话' && <button onClick={layout?.toggleHistory}>切换已有历史栏</button>}
      <Link to="/knowledge?id=next">另一知识库</Link>
    </div>
  );
}
function HomeRoute() {
  const location = useLocation();
  return new URLSearchParams(location.search).has('purpose') ? (
    <Navigate to="/session" replace />
  ) : (
    <div />
  );
}
function setup(initial = '/') {
  const routes: RouteObject[] = [
    { path: '/', element: <HomeRoute /> },
    { path: '/desktop', element: <div /> },
    {
      path: '/session',
      element: <SessionLayout />,
      children: [
        { index: true, element: <Editor name="会话" /> },
        { path: ':id', element: <Editor name="会话" /> }
      ]
    },
    { path: '/agent', element: <Navigate to="/session" replace /> },
    { path: '/knowledge', element: <Editor name="知识库" /> },
    { path: '/files', element: <Editor name="文件" /> },
    { path: '/tenant/users', element: <Editor name="成员管理" /> },
    { path: '/tenant/unregistered', element: <Editor name="未注册管理页" /> },
    { path: '/highlights', element: <Editor name="收藏" /> },
    { path: '/settings', element: <Editor name="设置" /> },
    { path: '/memory/personal', element: <Editor name="记忆" /> },
    { path: '/automations', element: <Editor name="自动化" /> },
    { path: '/applications', element: <Editor name="应用" /> },
    { path: '/market/:tab', element: <Editor name="商店" /> }
  ];
  const router = createMemoryRouter(
    [{ element: <DesktopWorkspace routes={routes} />, children: routes }],
    { initialEntries: [initial] }
  );
  render(<RouterProvider router={router} />);
  return router;
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  state.user = {
    id: 'user',
    accountId: 'account',
    tenantId: 'tenant',
    productSurface: 'application'
  };
  state.appearance = { style: 'web', compact: false };
  state.emptyHistory = false;
});

describe('unified application shell', () => {
  it('exposes work destinations directly without an application launcher', () => {
    setup();
    const rail = screen.getByRole('navigation', { name: '主导航' });
    for (const [name, href] of [
      ['文件与资料', '/files'],
      ['记忆', '/memory/personal'],
      ['智能体中心', '/market/agents'],
      ['技能', '/market/skills'],
      ['插件', '/market/plugins'],
      ['会话', '/'],
      ['自动化任务', '/automations']
    ]) {
      expect(within(rail).getByRole('link', { name }).getAttribute('href')).toBe(href);
    }
    for (const name of ['全部应用', '此刻', '事项', '知识库', '应用商店', '能力转化'])
      expect(within(rail).queryByRole('link', { name })).toBeNull();
    expect(within(rail).getAllByRole('link', { name: '会话' })).toHaveLength(1);
    expect(
      Array.from(rail.querySelectorAll('.workspace-rail-primary > a')).map((link) =>
        link.getAttribute('aria-label')
      )
    ).toEqual([
      '会话',
      '文件与资料',
      '记忆',
      '智能体中心',
      '技能',
      '插件',
      '自动化任务',
      '能力与授权'
    ]);
    expect(rail.querySelector('.workspace-rail-primary > a:last-of-type')?.nextElementSibling).toBe(
      within(rail).getByRole('button', { name: '更多' })
    );
  });

  it('opens the remaining catalogs on hover and closes after choosing one', async () => {
    const router = setup('/market/skills');
    const more = screen.getByRole('button', { name: '更多' });
    fireEvent.mouseEnter(more);
    const menu = await screen.findByRole('menu', { name: '更多功能' });
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['GenUI', '模型', '工作流']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'GenUI' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/market/genui'));
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.classList.contains('is-active')).toBe(true);
  });

  it('supports keyboard navigation and Escape in the more menu', async () => {
    setup();
    const more = screen.getByRole('button', { name: '更多' });
    more.focus();
    fireEvent.keyDown(more, { key: 'ArrowDown' });
    const menu = await screen.findByRole('menu', { name: '更多功能' });
    const links = within(menu).getAllByRole('menuitem');
    await waitFor(() => expect(document.activeElement).toBe(links[0]));
    fireEvent.keyDown(links[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(links[1]);
    fireEvent.keyDown(links[1], { key: 'Escape' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
  });

  it('keeps agent and skill destinations independently reachable', async () => {
    setup('/market/agents');
    const rail = screen.getByRole('navigation', { name: '主导航' });
    const agents = within(rail).getByRole('link', { name: '智能体中心' });
    const store = within(rail).getByRole('link', { name: '技能' });
    expect(agents.getAttribute('aria-current')).toBe('page');
    expect(store.getAttribute('aria-current')).toBeNull();
    fireEvent.click(store);
    await waitFor(() =>
      expect(screen.getByLabelText('商店地址').textContent).toBe('/market/skills')
    );
    expect(store.getAttribute('aria-current')).toBe('page');
    expect(agents.getAttribute('href')).toBe('/market/agents');
  });

  it.each(['/tenant/users', '/tenant/unregistered'])(
    'does not mount or retain management deep links in application mode (%s)',
    (path) => {
      setup(path);
      expect(screen.getByRole('heading', { name: '当前入口不可用。' })).toBeTruthy();
      expect(screen.getByRole('link', { name: '返回首页' }).getAttribute('href')).toBe('/');
      expect(screen.queryByLabelText('成员管理草稿')).toBeNull();
      expect(screen.queryByLabelText('未注册管理页草稿')).toBeNull();
      expect(localStorage.length).toBe(0);
    }
  );

  it('allows Web management pages through to their own permission guards', async () => {
    state.user.productSurface = 'web';
    setup('/tenant/users');
    expect(await screen.findByLabelText('成员管理草稿')).toBeTruthy();
  });

  it('leaves only project creation when there are no projects or conversations', async () => {
    state.emptyHistory = true;
    setup();
    await screen.findByRole('button', { name: '新建项目' });
    expect(screen.queryByRole('button', { name: '项目' })).toBeNull();
    expect(screen.queryByRole('button', { name: '未归入项目' })).toBeNull();
    expect(screen.queryByText('暂无未归入项目的会话')).toBeNull();
    expect(screen.queryByText('将相关会话与资料整理到项目中。')).toBeNull();
  });

  it('starts a new conversation on the unified home from an existing session', async () => {
    const router = setup('/session/one');
    await screen.findByLabelText('会话草稿');
    fireEvent.click(screen.getByRole('link', { name: '新会话' }));
    await screen.findByLabelText('首页草稿');
    expect(router.state.location.pathname).toBe('/');
    expect(router.state.location.state).toEqual({ newConversation: true });
  });

  it('uses one global search for the rail and shortcut, without a second sidebar search', async () => {
    setup();
    expect(screen.queryByRole('button', { name: '搜索会话' })).toBeNull();
    expect(screen.getAllByRole('link', { name: '收起会话侧栏' })).toHaveLength(1);
    const history = screen.getByRole('navigation', { name: '会话历史' });
    expect(within(history).getByRole('link', { name: '新会话' }).getAttribute('href')).toBe('/');
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(await screen.findByRole('dialog', { name: '搜索工作空间' })).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '关闭搜索' }));
    fireEvent.click(screen.getByRole('button', { name: '搜索全部内容' }));
    expect(await screen.findByRole('dialog', { name: '搜索工作空间' })).toBeTruthy();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('switches the entire right area and restores home navigation state on return', async () => {
    setup();
    const rail = screen.getByRole('navigation', { name: '主导航' });
    const history = screen.getByRole('navigation', { name: '会话历史' });
    fireEvent.click(await within(history).findByRole('button', { name: '未归入项目' }));
    for (const name of ['文件与资料', '记忆', '自动化任务', '技能', '系统设置']) {
      fireEvent.click(within(rail).getByRole('link', { name }));
      await waitFor(() =>
        expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull()
      );
      expect(screen.queryByRole('button', { name: '展开会话侧栏' })).toBeNull();
    }
    fireEvent.click(within(rail).getByRole('link', { name: '会话' }));
    await waitFor(() => expect(screen.getByRole('navigation', { name: '会话历史' })).toBe(history));
    expect(
      within(history).getByRole('button', { name: '未归入项目' }).getAttribute('aria-expanded')
    ).toBe('false');
    fireEvent.click(within(history).getByRole('link', { name: '新会话' }));
    await screen.findByLabelText('首页草稿');
    expect(within(rail).getByRole('link', { name: '会话' }).getAttribute('aria-current')).toBe(
      'page'
    );
  });

  it('does not expose home navigation on direct application entry', async () => {
    setup('/files');
    await screen.findByLabelText('文件草稿');
    expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
    expect(screen.queryByRole('button', { name: '展开会话侧栏' })).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: '会话' }));
    expect(await screen.findByRole('navigation', { name: '会话历史' })).toBeTruthy();
  });

  it('removes the mobile history overlay when switching applications from the bottom bar', async () => {
    state.appearance = { style: 'android', compact: true };
    setup();
    const bar = screen.getByRole('navigation', { name: '主导航' });
    // On the session surface the 会话 tab reveals the existing 项目与会话
    // panel — the SAME single history content inside the shared drawer.
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    const history = await screen.findByRole('navigation', { name: '会话历史' });
    expect(screen.getByRole('dialog', { name: '项目与会话' })).toBeTruthy();
    expect(within(history).getByRole('link', { name: '新会话' })).toBeTruthy();
    expect(within(history).getByRole('button', { name: '搜索会话' })).toBeTruthy();
    // Applications open through the SAME catalog via the 应用 sheet.
    fireEvent.click(within(bar).getByRole('button', { name: '全部应用' }));
    const sheet = await screen.findByRole('dialog', { name: '全部应用' });
    fireEvent.click(within(sheet).getByRole('link', { name: /^文件与资料/ }));
    await screen.findByLabelText('文件草稿');
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull()
    );
    expect(document.querySelector('.sess-main')?.hasAttribute('inert')).toBe(false);
  });

  it('reuses one history sidebar across home and nested session routes', async () => {
    const router = setup();
    const history = await screen.findByRole('navigation', { name: '会话历史' });
    const rail = screen.getByRole('navigation', { name: '主导航' });
    expect(screen.getByText('统一首页')).toBeTruthy();
    fireEvent.click(await within(history).findByRole('button', { name: '未归入项目' }));
    await act(async () => {
      await router.navigate('/session/one');
    });
    await screen.findByLabelText('会话草稿');
    expect(screen.getAllByRole('navigation', { name: '会话历史' })).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: '会话历史' })).toBe(history);
    expect(screen.getByRole('navigation', { name: '主导航' })).toBe(rail);
    expect(
      within(history).getByRole('button', { name: '未归入项目' }).getAttribute('aria-expanded')
    ).toBe('false');
    expect(document.querySelector('.desktop-application-window')).toBeNull();
    expect(screen.queryByRole('navigation', { name: '桌面应用栏' })).toBeNull();
    expect(await screen.findByText('会话工具栏')).toBeTruthy();
    fireEvent.click(screen.getByText('切换已有历史栏'));
    expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开会话侧栏' }));
    expect(screen.getByRole('navigation', { name: '会话历史' })).toBe(history);
  });

  it('toggles history from the logo without navigating or replacing the conversation draft', async () => {
    const router = setup('/session/one?view=current#draft');
    const input = (await screen.findByLabelText('会话草稿')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '未发送的会话草稿' } });
    const history = screen.getByRole('navigation', { name: '会话历史' });
    const location = router.state.location;
    for (let index = 0; index < 3; index++) {
      const logo = screen.getByRole('link', { name: '收起会话侧栏' });
      expect(logo.getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(logo);
      expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
      expect(logo.getAttribute('aria-expanded')).toBe('false');
      expect(router.state.location).toBe(location);
      expect(input.value).toBe('未发送的会话草稿');
      fireEvent.click(screen.getByRole('link', { name: '展开会话侧栏' }));
      expect(screen.getByRole('navigation', { name: '会话历史' })).toBe(history);
      expect(router.state.location).toBe(location);
      expect(screen.getByLabelText('会话草稿')).toBe(input);
      expect(input.value).toBe('未发送的会话草稿');
    }
  });

  it('toggles compact conversation history from the bottom bar while preserving its draft', async () => {
    state.appearance = { style: 'android', compact: true };
    const router = setup('/session/one');
    const input = (await screen.findByLabelText('会话草稿')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '窄屏会话草稿' } });
    const location = router.state.location;
    expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
    const bar = screen.getByRole('navigation', { name: '主导航' });
    const sessionsTab = within(bar).getByRole('link', { name: '会话' });
    fireEvent.click(sessionsTab);
    expect(screen.getByRole('navigation', { name: '会话历史' })).toBeTruthy();
    fireEvent.click(sessionsTab);
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull()
    );
    expect(router.state.location).toBe(location);
    expect(input.value).toBe('窄屏会话草稿');
  });

  it('restores retained surfaces and drafts when switching groups on phones', async () => {
    state.appearance = { style: 'android', compact: true };
    const router = setup('/session/one');
    const sessionInput = (await screen.findByLabelText('会话草稿')) as HTMLInputElement;
    fireEvent.change(sessionInput, { target: { value: '会话里的草稿' } });
    const bar = screen.getByRole('navigation', { name: '主导航' });
    // Open a resource detail route with state-bearing search inside the app.
    await act(async () => {
      await router.navigate('/files?id=first');
    });
    const fileInput = (await screen.findByLabelText('文件草稿')) as HTMLInputElement;
    fireEvent.change(fileInput, { target: { value: '文件里的草稿' } });
    // Switch to the third group (我的 → 系统设置), then back to 应用 → 文件与资料.
    fireEvent.click(within(bar).getByRole('button', { name: '个人中心' }));
    const accountSheet = await screen.findByRole('dialog', { name: '个人中心' });
    fireEvent.click(within(accountSheet).getByRole('link', { name: /^系统设置/ }));
    await screen.findByLabelText('设置草稿');
    fireEvent.click(within(bar).getByRole('button', { name: '全部应用' }));
    const appsSheet = await screen.findByRole('dialog', { name: '全部应用' });
    fireEvent.click(within(appsSheet).getByRole('link', { name: /^文件与资料/ }));
    // The retained document/detail route AND its draft come back — the sheet
    // selection went through the host's activation authority.
    await waitFor(() => expect(router.state.location.search).toBe('?id=first'));
    expect((screen.getByLabelText('文件草稿') as HTMLInputElement).value).toBe('文件里的草稿');
    // Back on 会话: the retained session route and draft return, not a bare
    // home href that would strand the conversation.
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/session/one'));
    expect((screen.getByLabelText('会话草稿') as HTMLInputElement).value).toBe('会话里的草稿');
  });

  it('preserves home and conversation drafts while other applications are active', async () => {
    const router = setup();
    const home = screen.getByLabelText('首页草稿') as HTMLInputElement;
    fireEvent.change(home, { target: { value: '还没有发送的想法' } });
    await act(async () => {
      await router.navigate('/session/one');
    });
    const session = (await screen.findByLabelText('会话草稿')) as HTMLInputElement;
    fireEvent.change(session, { target: { value: '继续讨论的草稿' } });
    await act(async () => {
      await router.navigate('/files');
    });
    expect(screen.queryByRole('textbox', { name: '会话草稿' })).toBeNull();
    await act(async () => {
      await router.navigate('/');
    });
    expect((screen.getByLabelText('首页草稿') as HTMLInputElement).value).toBe('还没有发送的想法');
    await act(async () => {
      await router.navigate('/session/one');
    });
    await waitFor(() =>
      expect((screen.getByLabelText('会话草稿') as HTMLInputElement).value).toBe('继续讨论的草稿')
    );
  });

  it('restores the last resource location from the rail and keeps all resource destinations reachable', async () => {
    const router = setup('/files?id=first');
    await screen.findByLabelText('文件草稿');
    const categories = screen.getByRole('navigation', { name: '资料分类' });
    expect(within(categories).getByRole('link', { name: '收藏夹' }).getAttribute('href')).toBe(
      '/highlights'
    );
    expect(within(categories).queryByRole('link', { name: '知识库' })).toBeNull();
    fireEvent.change(screen.getByLabelText('文件草稿'), { target: { value: '文件草稿内容' } });
    await act(async () => {
      await router.navigate('/settings');
    });
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '主导航' })).getByRole('link', {
        name: '文件与资料'
      })
    );
    await waitFor(() => expect(router.state.location.search).toBe('?id=first'));
    expect((screen.getByLabelText('文件草稿') as HTMLInputElement).value).toBe('文件草稿内容');
  });

  it('keeps the marketplace in one surface and supports browser back', async () => {
    const router = setup('/market/plugins');
    const input = await screen.findByLabelText('商店草稿');
    fireEvent.change(input, { target: { value: '筛选条件' } });
    await act(async () => {
      await router.navigate('/market/skills');
    });
    expect(screen.getByLabelText('商店草稿')).toBe(input);
    await act(async () => {
      await router.navigate(-1);
    });
    expect(screen.getByLabelText('商店地址').textContent).toBe('/market/plugins');
    expect((input as HTMLInputElement).value).toBe('筛选条件');
  });

  it('clears retained application state when the account changes', async () => {
    const router = setup('/files');
    fireEvent.change(await screen.findByLabelText('文件草稿'), {
      target: { value: '原账号私有内容' }
    });
    state.user = {
      id: 'other',
      accountId: 'other-account',
      tenantId: 'other-tenant',
      productSurface: 'application'
    };
    await act(async () => {
      await router.navigate('/settings');
    });
    await act(async () => {
      await router.navigate('/files');
    });
    expect(((await screen.findByLabelText('文件草稿')) as HTMLInputElement).value).toBe('');
  });

  it.each(['/?purpose=conversion', '/agent'])('preserves the legacy redirect %s', async (path) => {
    setup(path);
    expect(await screen.findByLabelText('会话地址')).toBeTruthy();
  });

  it('makes the shared sidebar accessible when starting on a compact viewport', async () => {
    state.appearance = { style: 'android', compact: true };
    setup();
    expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull();
    const bar = screen.getByRole('navigation', { name: '主导航' });
    fireEvent.click(within(bar).getByRole('link', { name: '会话' }));
    const history = await screen.findByRole('navigation', { name: '会话历史' });
    // The panel stays searchable on phones through the same session search.
    fireEvent.click(within(history).getByRole('button', { name: '搜索会话' }));
    expect(await screen.findByRole('dialog', { name: '搜索会话' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭搜索' }));
    fireEvent.click(await within(history).findByRole('link', { name: '已有会话' }));
    await waitFor(() => expect(screen.queryByRole('navigation', { name: '会话历史' })).toBeNull());
  });

  it('assigns resources and historical management links to their authoritative applications', () => {
    expect(applicationForLocation({ pathname: '/highlights', search: '' }).id).toBe('highlights');
    expect(
      applicationForLocation({ pathname: '/tenant/settings', search: '?section=appearance' }).id
    ).toBe(applicationForLocation({ pathname: '/settings', search: '' }).id);
  });
});
