import { createPortal } from 'react-dom';
import { App as AntApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within, cleanup } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';
import {
  createMemoryRouter,
  RouterProvider,
  Navigate,
  Link,
  useLocation,
  type RouteObject
} from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DesktopWorkspace from './DesktopWorkspace';
import { applicationForLocation } from './applications';
import { useDesktopWindow } from '@keeco/components/advanced/DesktopWindowContext';
import { DocumentNavigationGuard } from '../../shared/agent/DocumentNavigationGuard';

const appearance = vi.hoisted(() => ({ style: 'macos', compact: false }));

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'user', tenantId: 'tenant' } })
}));
vi.mock('../desktop/DesktopHome', () => ({
  default: ({
    composerHidden,
    windowCards
  }: {
    composerHidden?: boolean;
    windowCards?: ReactNode;
  }) => (
    <main aria-label="桌面">
      {!composerHidden && <input aria-label="桌面消息输入" />}
      <Link to="/agent?prompt=你好" state={{ composerLaunchId: 'local:desktop:launch:1' }}>
        发送桌面消息
      </Link>
      <Link to="/knowledge">打开知识库</Link>
      <Link to="/automations">打开自动化任务</Link>
      <Link to="/settings">打开设置</Link>
      <Link to="/knowledge?id=first" state={{ desktopWindowMaximized: true }}>
        放大小窗
      </Link>
      {windowCards}
    </main>
  )
}));
vi.mock('../../shared/systemAppearance/preferences', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../shared/systemAppearance/preferences')>()),
  useDesktopStyle: () => appearance
}));
function Editor({ name }: { name: string }) {
  const [draft, setDraft] = useState('');
  const location = useLocation();
  const desktopWindow = useDesktopWindow();
  useEffect(() => {
    desktopWindow?.setCloseWarning(draft ? '有未保存内容' : undefined);
  }, [draft, desktopWindow]);
  return (
    <div>
      {desktopWindow?.titlebarElement &&
        createPortal(<span>{name}页面标题</span>, desktopWindow.titlebarElement)}
      <label>
        {name}草稿
        <input value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      <output aria-label={`${name}地址`}>{location.pathname + location.search}</output>
      <Link to="/knowledge?id=second">打开另一知识库</Link>
    </div>
  );
}
function setup(initial = '/desktop', uxReview = false, canLeave?: () => Promise<boolean>) {
  const routes: RouteObject[] = [
    { path: '/desktop', element: <div /> },
    { path: '/agent', element: <Editor name="协作" /> },
    { path: '/session', element: <Editor name="会话" /> },
    { path: '/asset-conversion', element: <Navigate to="/?purpose=conversion" replace /> },
    { path: '/', element: <Navigate to="/session" replace /> },
    {
      path: '/knowledge',
      element: (
        <>
          {canLeave ? <DocumentNavigationGuard active canLeave={canLeave} /> : null}
          <Editor name="知识库" />
        </>
      )
    },
    { path: '/automations', element: <Editor name="任务" /> },
    { path: '/settings', element: <Editor name="设置" /> },
    ...[
      'plugins',
      'agents',
      'agent',
      'workflow',
      'skills',
      'models',
      'workflows',
      'agents/detail',
      'models/detail',
      'workflows/detail'
    ].map((section) => ({
      path: `/market/${section}`,
      element: <Editor name="商店" />
    })),
    { path: '/tenant/users', element: <Editor name="组织" /> },
    { path: '/tenant/settings', element: <Navigate to="/tenant/enterprise-integration" replace /> },
    { path: '/tenant/enterprise-integration', element: <Editor name="企业集成" /> },
    { path: '/tenant/models', element: <Editor name="模型" /> },
    { path: '/tenant/gateway-requests', element: <Navigate to="/tenant/traces" replace /> },
    { path: '/tenant/traces', element: <Editor name="调用记录" /> }
  ];
  const router = createMemoryRouter(
    [{ element: <DesktopWorkspace routes={routes} uxReview={uxReview} />, children: routes }],
    { initialEntries: [initial] }
  );
  render(
    <AntApp>
      <RouterProvider router={router} />
    </AntApp>
  );
  return router;
}
afterEach(() => {
  cleanup();
  appearance.style = 'macos';
  appearance.compact = false;
});

describe('desktop application windows', () => {
  it('keeps the guarded editor alive until minimizing navigation is approved, and preserves it if refused', async () => {
    let finish!: (allowed: boolean) => void;
    const guard = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        })
    );
    const router = setup('/knowledge', false, guard);
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    await waitFor(() => expect(guard).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('知识库草稿')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/knowledge');
    await act(async () => {
      finish(false);
    });
    expect(screen.getByLabelText('知识库草稿')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    await waitFor(() => expect(guard).toHaveBeenCalledTimes(2));
    await act(async () => {
      finish(true);
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/desktop'));
    expect(screen.getByRole('main', { name: '桌面' })).toBeTruthy();
  });
  it.each([
    ['appearance', '/settings'],
    ['account', '/settings'],
    ['about', '/settings'],
    ['help-feedback', '/settings'],
    ['default-initial-password', '/tenant/default-password'],
    ['speech-recognition', '/tenant/speech-recognition'],
    ['', '/tenant/enterprise-integration'],
    ['unknown', '/tenant/enterprise-integration']
  ])('assigns old settings section %s to its destination window', (section, destination) => {
    const expected = applicationForLocation({ pathname: destination, search: '' });
    for (const pathname of ['/tenant/settings', '/admin/tenant/settings']) {
      expect(applicationForLocation({ pathname, search: `?section=${section}&tid=local` }).id).toBe(
        expected.id
      );
    }
  });

  it('redirects old tenant settings without an empty overview window', async () => {
    setup('/tenant/settings');
    expect(await screen.findByRole('textbox', { name: '企业集成草稿' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: '工作区总览窗口' })).toBeNull();
  });

  it('opens legacy gateway links without leaving an overview window behind', async () => {
    setup('/tenant/gateway-requests');
    await screen.findByLabelText('调用记录地址');
    expect(screen.getAllByRole('region', { name: '模型与供应商窗口' })).toHaveLength(1);
    expect(screen.queryByRole('region', { name: '工作区总览窗口' })).toBeNull();
  });
  it.each(['/asset-conversion', '/?purpose=conversion', '/?purpose=automation'])(
    'redirects legacy %s into one session window without an empty application',
    async (path) => {
      setup(path);
      await screen.findByLabelText('会话地址');
      expect(screen.getAllByRole('region', { name: '会话窗口' })).toHaveLength(1);
      expect(screen.queryByRole('region', { name: '能力转化窗口' })).toBeNull();
      expect(screen.queryByRole('region', { name: '自动化任务窗口' })).toBeNull();
      expect(screen.getByLabelText('会话地址').textContent).toBe('/session');
    }
  );

  it('keeps every marketplace category in the same application window', async () => {
    const router = setup('/market/plugins');
    await screen.findByRole('region', { name: '应用商店窗口' });
    for (const section of [
      'agents',
      'agent',
      'workflow',
      'skills',
      'models',
      'workflows',
      'plugins',
      'agents/detail',
      'models/detail',
      'workflows/detail'
    ]) {
      await act(async () => {
        await router.navigate(`/market/${section}`);
      });
      expect(screen.getAllByRole('region', { name: '应用商店窗口' })).toHaveLength(1);
      expect(screen.queryByRole('region', { name: '智能体中心窗口' })).toBeNull();
      expect(screen.getByLabelText('商店地址').textContent).toBe(`/market/${section}`);
    }
  });

  it.each(['web', 'windows', 'macos'])(
    'places page navigation in the toolbar for %s and supports forward history',
    async (style) => {
      appearance.style = style;
      setup('/knowledge?id=first');
      const panel = await screen.findByRole('region', { name: '知识库窗口' });
      fireEvent.click(within(panel).getByRole('link', { name: '打开另一知识库' }));
      const back = await within(panel).findByRole('button', { name: '返回窗口上一页' });
      expect(back.closest('[data-window-slot="toolbar"]')).toBeTruthy();
      expect(back.closest('.desktop-window-controls')).toBeNull();
      expect(
        panel.querySelector('.desktop-window-titlebar')?.getAttribute('data-window-style')
      ).toBe(style);
      fireEvent.click(back);
      await waitFor(() =>
        expect(within(panel).getByLabelText('知识库地址').textContent).toBe('/knowledge?id=first')
      );
      const forward = within(panel).getByRole('button', { name: '前进窗口下一页' });
      expect((forward as HTMLButtonElement).disabled).toBe(false);
      fireEvent.click(forward);
      await waitFor(() =>
        expect(within(panel).getByLabelText('知识库地址').textContent).toBe('/knowledge?id=second')
      );
      fireEvent.click(back);
      fireEvent.click(within(panel).getByRole('link', { name: '打开另一知识库' }));
      await waitFor(() =>
        expect(
          (within(panel).getByRole('button', { name: '前进窗口下一页' }) as HTMLButtonElement)
            .disabled
        ).toBe(true)
      );
      const controls = within(panel).getByRole('group', { name: '窗口操作' });
      expect(within(controls).getAllByRole('button')).toHaveLength(3);
    }
  );

  it('hosts page titles in the common titlebar without a workspace subtitle', async () => {
    setup('/knowledge');
    const panel = await screen.findByRole('region', { name: '知识库窗口' });
    const title = await within(panel).findByText('知识库页面标题');
    expect(title.closest('.desktop-window-titlebar')).toBeTruthy();
    expect(panel.querySelector('[data-window-slot="application"]')).toBeTruthy();
    expect(within(panel).queryByText('KeeCo 工作空间')).toBeNull();
    expect(within(panel).getByRole('group', { name: '窗口操作' })).toBeTruthy();
  });
  it('keeps multiple desktop windows visible, raises the selected window and retains drafts', async () => {
    const router = setup('/knowledge');
    const knowledge = await screen.findByRole('region', { name: '知识库窗口' });
    fireEvent.click(within(knowledge).getByRole('button', { name: '还原窗口' }));
    const editor = screen.getByRole('textbox', { name: '知识库草稿' }) as HTMLInputElement;
    fireEvent.change(editor, { target: { value: '并排保留的草稿' } });
    await act(async () => {
      await router.navigate('/settings');
    });
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    const settings = screen.getByRole('region', { name: '系统设置窗口' });
    expect(knowledge.hidden).toBe(false);
    expect(settings.hidden).toBe(false);
    expect(knowledge.querySelector('.desktop-window-content')?.hasAttribute('inert')).toBe(true);
    fireEvent.pointerDown(knowledge);
    expect(router.state.location.pathname).toBe('/knowledge');
    expect(Number(knowledge.style.zIndex)).toBeGreaterThan(Number(settings.style.zIndex));
    expect(screen.getByRole('textbox', { name: '知识库草稿' })).toBe(editor);
    expect(editor.value).toBe('并排保留的草稿');
  });

  it('creates a real minimized card, restores the same editor and closes via the unsaved-content guard', async () => {
    setup('/knowledge?id=first');
    const editor = (await screen.findByRole('textbox', { name: '知识库草稿' })) as HTMLInputElement;
    fireEvent.change(editor, { target: { value: '最小化后的草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    const card = screen.getByRole('region', { name: '知识库最小化卡片' });
    expect(card.textContent).toContain('有未保存内容');
    fireEvent.click(within(card).getByRole('button', { name: '恢复知识库窗口' }));
    expect(screen.getByRole('textbox', { name: '知识库草稿' })).toBe(editor);
    expect(editor.value).toBe('最小化后的草稿');
    expect(screen.getByLabelText('知识库地址').textContent).toBe('/knowledge?id=first');
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭知识库卡片' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭窗口' }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '知识库最小化卡片' })).toBeNull()
    );
  });

  it('raises a background application when its maximize control is used', async () => {
    const router = setup('/knowledge');
    const knowledge = await screen.findByRole('region', { name: '知识库窗口' });
    fireEvent.click(within(knowledge).getByRole('button', { name: '还原窗口' }));
    await act(async () => {
      await router.navigate('/settings');
    });
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    fireEvent.click(within(knowledge).getByRole('button', { name: '最大化窗口' }));
    expect(router.state.location.pathname).toBe('/knowledge');
    expect(knowledge.dataset.windowState).toBe('maximized');
    expect(screen.queryByRole('region', { name: '系统设置窗口' })).toBeNull();
  });

  it('minimizes only the selected window and returns to the next open application', async () => {
    const router = setup('/knowledge');
    await screen.findByRole('textbox', { name: '知识库草稿' });
    await act(async () => {
      await router.navigate('/settings');
    });
    fireEvent.click(screen.getByRole('button', { name: '收起系统设置窗口' }));
    expect(router.state.location.pathname).toBe('/knowledge');
    expect(screen.getByRole('textbox', { name: '知识库草稿' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    expect(screen.getByRole('region', { name: '系统设置最小化卡片' })).toBeTruthy();
  });

  it('suspends windows in a different tenant context while preserving their editor', async () => {
    const router = setup('/tenant/users?tid=first');
    const editor = (await screen.findByRole('textbox', { name: '组织草稿' })) as HTMLInputElement;
    fireEvent.change(editor, { target: { value: '第一个租户' } });
    await act(async () => {
      await router.navigate('/tenant/models?tid=second');
    });
    expect(screen.queryByRole('region', { name: '组织与访问窗口' })).toBeNull();
    expect(screen.getByRole('region', { name: '模型与供应商窗口' })).toBeTruthy();
    await act(async () => {
      await router.navigate('/tenant/users?tid=first');
    });
    expect(screen.getByRole('textbox', { name: '组织草稿' })).toBe(editor);
    expect(editor.value).toBe('第一个租户');
  });

  it('suspends ordinary work windows and desktop requests while another tenant is foreground', async () => {
    const router = setup('/knowledge');
    const editor = (await screen.findByRole('textbox', { name: '知识库草稿' })) as HTMLInputElement;
    fireEvent.change(editor, { target: { value: '自己的工作内容' } });
    await act(async () => {
      await router.navigate('/tenant/users?tid=other');
    });
    expect(screen.queryByRole('region', { name: '知识库窗口' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '桌面消息输入' })).toBeNull();
    await act(async () => {
      await router.navigate('/knowledge');
    });
    expect(screen.getByRole('textbox', { name: '知识库草稿' })).toBe(editor);
    expect(editor.value).toBe('自己的工作内容');
    expect(screen.queryByRole('textbox', { name: '桌面消息输入' })).toBeNull();
  });

  it.each(['ios', 'android'])(
    'uses one foreground window and no resize controls for %s',
    async (style) => {
      appearance.style = style;
      const router = setup('/knowledge');
      await screen.findByRole('textbox', { name: '知识库草稿' });
      await act(async () => {
        await router.navigate('/settings');
      });
      expect(screen.queryByRole('region', { name: '知识库窗口' })).toBeNull();
      expect(screen.getByRole('region', { name: '系统设置窗口' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: '调整窗口右边缘' })).toBeNull();
      expect(screen.queryByRole('navigation', { name: '已打开的应用' })).toBeNull();
      expect(screen.getByRole('button', { name: '切换应用' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: '关闭系统设置窗口' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '返回桌面' }));
      await screen.findByRole('textbox', { name: '桌面消息输入' });
      expect(screen.queryByRole('navigation', { name: '已打开的应用' })).toBeNull();
      expect(screen.queryByRole('region', { name: '系统设置窗口' })).toBeNull();
    }
  );
  it('enables UX sizing without a toolbar and preserves the mounted business editor', async () => {
    setup('/knowledge', true);
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    const input = await screen.findByRole('textbox', { name: '知识库草稿' });
    fireEvent.change(input, { target: { value: '保留真实编辑状态' } });
    expect(screen.queryByRole('switch', { name: '窗口实验' })).toBeNull();
    const panel = screen.getByRole('region', { name: '知识库窗口' });
    const bounds = {
      left: 180,
      top: 72,
      width: 800,
      height: 480,
      right: 980,
      bottom: 552,
      x: 180,
      y: 72,
      toJSON: () => ({})
    };
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue(bounds);
    vi.spyOn(panel.parentElement!, 'getBoundingClientRect').mockReturnValue({
      ...bounds,
      left: 0,
      top: 0,
      width: 1280,
      height: 800
    });
    fireEvent.keyDown(screen.getByRole('button', { name: '调整窗口右边缘' }), { key: 'ArrowLeft' });
    expect(panel.style.width).toBe('792px');
    fireEvent.click(within(panel).getByRole('button', { name: '最大化窗口' }));
    expect(panel.style.width).toBe('');
    expect(screen.queryByRole('button', { name: '调整窗口右边缘' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: '还原窗口' }));
    expect(panel.style.width).toBe('792px');
    expect(screen.getByRole('textbox', { name: '知识库草稿' })).toBe(input);
    expect((input as HTMLInputElement).value).toBe('保留真实编辑状态');
  });
  it('enables shared resizing after restoring the default maximized window', async () => {
    setup('/knowledge');
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    await screen.findByRole('textbox', { name: '知识库草稿' });
    expect(screen.queryByRole('switch', { name: '窗口实验' })).toBeNull();
    expect(screen.getByRole('button', { name: '调整窗口右边缘' })).toBeTruthy();
  });
  it('opens a fresh composer when starting a new collaboration after an existing conversation', async () => {
    const router = setup('/agent?cid=existing-conversation');
    fireEvent.change(await screen.findByRole('textbox', { name: '协作草稿' }), {
      target: { value: '旧会话内容' }
    });
    await act(async () => {
      await router.navigate('/agent');
    });
    expect((screen.getByRole('textbox', { name: '协作草稿' }) as HTMLInputElement).value).toBe('');
    expect(screen.getAllByRole('region', { name: '会话窗口' })).toHaveLength(1);
  });
  it.each(['web', 'macos', 'windows'])(
    'hands the composer to collaboration in %s and keeps the launched instance through submission',
    async (style) => {
      appearance.style = style;
      const router = setup();
      fireEvent.click(screen.getByRole('link', { name: '发送桌面消息' }));
      const input = await screen.findByRole('textbox', { name: '协作草稿' });
      expect(screen.queryByRole('textbox', { name: '桌面消息输入' })).toBeNull();
      const panel = screen.getByRole('region', { name: '会话窗口' });
      expect(panel.parentElement?.className).toContain('has-collaboration-window');
      fireEvent.change(input, { target: { value: '正在发送的内容' } });
      await act(async () => {
        await router.navigate('/agent?cid=server-conversation');
      });
      expect(screen.getByRole('textbox', { name: '协作草稿' })).toBe(input);
      expect((input as HTMLInputElement).value).toBe('正在发送的内容');
      await act(async () => {
        await router.navigate('/desktop');
      });
      expect(screen.getByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
      await act(async () => {
        await router.navigate('/agent?cid=server-conversation');
      });
      expect(screen.getByRole('textbox', { name: '协作草稿' })).toBe(input);
      await act(async () => {
        await router.navigate('/agent?prompt=新消息', {
          state: { composerLaunchId: 'local:desktop:launch:2' }
        });
      });
      expect((screen.getByRole('textbox', { name: '协作草稿' }) as HTMLInputElement).value).toBe(
        ''
      );
      fireEvent.click(screen.getByRole('button', { name: '关闭会话窗口' }));
      expect(await screen.findByRole('textbox', { name: '桌面消息输入' })).toBeTruthy();
    }
  );
  it('opens Web widgets as windows with the shared controls and returns home on close', async () => {
    appearance.style = 'web';
    const router = setup();
    fireEvent.click(screen.getByRole('link', { name: '放大小窗' }));
    const panel = await screen.findByRole('region', { name: '知识库窗口' });
    expect(panel.className).toContain('is-maximized');
    expect(panel.parentElement?.className).toContain('workspace-web');
    const controls = within(panel).getByRole('group', { name: '窗口操作' });
    expect(within(controls).getAllByRole('button')).toHaveLength(3);
    fireEvent.click(within(controls).getByRole('button', { name: '还原窗口' }));
    expect(panel.className).not.toContain('is-maximized');
    fireEvent.click(within(controls).getByRole('button', { name: '关闭知识库窗口' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '知识库窗口' })).toBeNull());
    expect(router.state.location.pathname).toBe('/desktop');
    expect(screen.getByRole('main', { name: '桌面' })).toBeTruthy();
  });
  it.each(['web', 'macos', 'windows'])(
    'maximizes and restores %s windows by double-clicking the titlebar',
    async (style) => {
      appearance.style = style;
      setup('/knowledge');
      const panel = await screen.findByRole('region', { name: '知识库窗口' });
      const titlebar = panel.querySelector('.desktop-window-titlebar')!;
      expect(panel.className).toContain('is-maximized');
      fireEvent.doubleClick(titlebar);
      expect(panel.className).not.toContain('is-maximized');
      fireEvent.doubleClick(titlebar);
      expect(panel.className).toContain('is-maximized');
    }
  );
  it('keeps the macOS app dock available to open and restore running applications', async () => {
    setup();
    const dock = screen.getByRole('navigation', { name: '桌面应用栏' });
    expect(within(dock).queryByRole('link', { name: '显示桌面' })).toBeNull();
    expect(within(dock).queryByRole('button', { name: '打开智能体中心' })).toBeNull();
    expect(within(dock).queryByRole('button', { name: '打开会话' })).toBeNull();
    // Office 工作台常驻应用栏，与文件并列。
    expect(within(dock).getByRole('button', { name: '打开Office' })).toBeTruthy();
    const knowledge = within(dock).getByRole('button', { name: '打开知识库' });
    fireEvent.click(knowledge);
    expect(screen.getByRole('region', { name: '知识库窗口' }).dataset.windowState).toBe(
      'maximized'
    );
    fireEvent.change(await screen.findByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '从应用栏恢复的草稿' }
    });
    expect(knowledge.getAttribute('aria-pressed')).toBe('true');
    expect(within(knowledge).getByLabelText('已打开')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    expect(knowledge.getAttribute('aria-pressed')).toBe('false');
    expect(within(knowledge).getByLabelText('已打开')).toBeTruthy();
    fireEvent.click(knowledge);
    expect(
      ((await screen.findByRole('textbox', { name: '知识库草稿' })) as HTMLInputElement).value
    ).toBe('从应用栏恢复的草稿');
    expect(screen.getAllByRole('region', { name: '知识库窗口' })).toHaveLength(1);
  });
  it('preserves each application draft and scoped location while switching or minimizing', async () => {
    setup();
    fireEvent.click(screen.getByRole('link', { name: '打开知识库' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '尚未保存的知识草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    fireEvent.click(screen.getByRole('link', { name: '打开自动化任务' }));
    fireEvent.change(await screen.findByRole('textbox', { name: '任务草稿' }), {
      target: { value: '任务草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '桌面应用栏' })).getByRole('button', {
        name: '打开知识库'
      })
    );
    expect(
      ((await screen.findByRole('textbox', { name: '知识库草稿' })) as HTMLInputElement).value
    ).toBe('尚未保存的知识草稿');
    expect(screen.getByLabelText('知识库地址').textContent).toBe('/knowledge');
    expect(screen.queryByRole('textbox', { name: '任务草稿' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '桌面应用栏' })).getByRole('button', {
        name: '打开自动化任务'
      })
    );
    expect(
      ((await screen.findByRole('textbox', { name: '任务草稿' })) as HTMLInputElement).value
    ).toBe('任务草稿');
  });
  it('opens deep links in an application window and supports maximize and restore', async () => {
    setup('/knowledge?id=first');
    const panel = await screen.findByRole('region', { name: '知识库窗口' });
    expect(screen.getByLabelText('知识库地址').textContent).toBe('/knowledge?id=first');
    expect(panel.className).toContain('is-maximized');
    expect(screen.queryByRole('navigation', { name: '桌面应用栏' })).toBeNull();
    expect(screen.queryByRole('main', { name: '桌面' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    expect(panel.className).not.toContain('is-maximized');
    expect(screen.getByRole('navigation', { name: '桌面应用栏' })).toBeTruthy();
  });
  it('opens widgets directly maximized and preserves content when restoring and reopening', async () => {
    setup();
    fireEvent.click(screen.getByRole('link', { name: '放大小窗' }));
    const panel = await screen.findByRole('region', { name: '知识库窗口' });
    expect(panel.className).toContain('is-maximized');
    expect(panel.parentElement?.className).toContain('has-maximized-window');
    fireEvent.change(screen.getByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '保留内容' }
    });
    fireEvent.click(screen.getByRole('button', { name: '还原窗口' }));
    fireEvent.click(screen.getByRole('button', { name: '收起知识库窗口' }));
    fireEvent.click(
      within(screen.getByRole('navigation', { name: '桌面应用栏' })).getByRole('button', {
        name: '打开知识库'
      })
    );
    expect(panel.className).toContain('is-maximized');
    expect((screen.getByRole('textbox', { name: '知识库草稿' }) as HTMLInputElement).value).toBe(
      '保留内容'
    );
  });
  it('closes a window only after confirming its unsaved changes', async () => {
    setup('/knowledge');
    fireEvent.change(await screen.findByRole('textbox', { name: '知识库草稿' }), {
      target: { value: '草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭知识库窗口' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('有未保存内容')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭窗口' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: '知识库窗口' })).toBeNull());
    expect(screen.getByRole('main', { name: '桌面' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: '已打开的应用' })).toBeNull();
  });
  it('restores a minimized window from its app button instead of mounting another instance', async () => {
    setup('/settings');
    await screen.findByRole('textbox', { name: '设置草稿' });
    fireEvent.click(screen.getByRole('button', { name: '收起系统设置窗口' }));
    fireEvent.click(screen.getByRole('link', { name: '打开设置' }));
    await screen.findByRole('textbox', { name: '设置草稿' });
    expect(screen.getAllByRole('region', { name: '系统设置窗口' })).toHaveLength(1);
  });
});
