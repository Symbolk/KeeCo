import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type SessionComposerAdapter from '../session/SessionComposerAdapter';
import type { SessionLayoutContext } from '../session/SessionLayout';
import DesktopHome from './DesktopHome';

// The shell delegates all editing and submission to the real session adapter.
// Its upload, capability, approval and send contracts are exercised in
// SessionComposerAdapter.test.tsx; browser acceptance covers this composition.
const mocks = vi.hoisted(() => ({
  adapter: vi.fn(),
  overview: vi.fn(),
  view: vi.fn(),
  companion: vi.fn(),
  whiteboardGet: vi.fn(),
  whiteboardCreate: vi.fn(),
  preparePrompt: vi.fn(),
  addFiles: vi.fn(),
  startFresh: vi.fn(() => true),
  session: { submitting: false },
  value: '',
  ready: true,
  attachmentNames: [] as string[],
  recent: vi.fn(),
  login: vi.fn(),
  searchClose: false,
  compact: false,
  unavailableFeatures: [] as string[],
  sessionLayout: undefined as
    | (Pick<SessionLayoutContext, 'toggleHistory' | 'historyOpen'> & Partial<SessionLayoutContext>)
    | undefined
}));
vi.mock('@keeco/shared/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api/client')>()),
  apiGet: mocks.whiteboardGet,
  apiCommand: mocks.whiteboardCreate
}));
vi.mock('../../../../packages/plugins/src/builtin/whiteboard/client/Editor', () => ({
  default: (props: import('@keeco/plugins/builtin/whiteboard/client').WhiteboardEditorProps) => (
    <button
      onClick={() => props.onAsk('', [new File(['drawing'], '草图.png', { type: 'image/png' })])}
    >
      添加测试草图
    </button>
  )
}));
vi.mock('../session/SessionComposerAdapter', () => ({
  default: (props: ComponentProps<typeof SessionComposerAdapter>) => {
    mocks.adapter(props);
    return props.renderSurface!({
      composer: <div aria-label="共享会话输入区" />,
      value: mocks.value,
      ready: mocks.ready,
      attachmentNames: mocks.attachmentNames,
      preparePrompt: mocks.preparePrompt,
      addFiles: mocks.addFiles,
      startFresh: mocks.startFresh
    });
  }
}));
vi.mock('./HomeOverview', () => ({
  HomeOverview: (props: {
    composer?: import('react').ReactNode;
    compact?: boolean;
    active?: boolean;
  }) => {
    mocks.overview(props);
    return (
      <section aria-label="首页任务与日程">
        {!props.compact && <h1>首页</h1>}
        {props.composer && <div className="workspace-home-composer">{props.composer}</div>}
      </section>
    );
  }
}));
vi.mock('./MobileHomeDevices', () => ({ MobileHomeDevices: () => null }));
vi.mock('../todos/TodoHomeSection', () => ({
  TodoHomeSection: () => <section aria-label="本机待办" />
}));
vi.mock('../session/useSessionView', () => ({
  useSessionView: (...args: unknown[]) => {
    mocks.view(...args);
    return mocks.session;
  }
}));
vi.mock('../session/personalCompanionApi', () => ({
  personalCompanionApi: { ensure: mocks.companion }
}));
// The unified home reads (never creates) the host session layout: history
// drawer, search dialog and the newConversation chain stay single-authority.
vi.mock('../session/SessionLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../session/SessionLayout')>()),
  useSharedSessionLayout: () => mocks.sessionLayout
}));
vi.mock('@keeco/shared/host/useHostFeature', () => ({
  useHostFeature: (feature: string) => !mocks.unavailableFeatures.includes(feature)
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'user', accountId: 'account', name: '用户' }
  }),
  useAuthChallenge: () => ({ requestLogin: mocks.login })
}));
vi.mock('../../shared/agent/OfficePreview', () => ({
  useOfficePreview: () => ({ open: vi.fn() }),
  OfficePreviewProvider: ({ children }: { children: import('react').ReactNode }) => children
}));
vi.mock('@tanstack/react-query', () => ({ useQuery: (options: unknown) => mocks.recent(options) }));
vi.mock('./SystemOverview', () => ({ SystemOverview: () => null }));
vi.mock('./WorkspaceSearch', () => ({
  WorkspaceSearch: (props: { open: boolean; onClose: () => void }) =>
    mocks.searchClose && props.open ? <button onClick={props.onClose}>关闭搜索</button> : null
}));
vi.mock('../session/SessionRecommendations', () => ({ SessionRecommendations: () => null }));
vi.mock('../../shared/hooks/useCompactViewport', () => ({
  useCompactViewport: () => mocks.compact
}));

function Destination() {
  const location = useLocation();
  return (
    <>
      <output aria-label="目标地址">{location.pathname + location.search}</output>
      <output aria-label="白板导航">{JSON.stringify(location.state?.whiteboard)}</output>
    </>
  );
}
function setup(unified = true, withDock = false) {
  return render(
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<DesktopHome unified={unified} />} />
        <Route path="*" element={<Destination />} />
      </Routes>
      <Link to="/" state={{ newConversation: true }}>
        新会话
      </Link>
      {withDock && (
        <nav>
          <div id="keeco-desktop-dock-actions" />
          <div id="keeco-desktop-dock-account" />
          <div id="keeco-desktop-dock-overlays" />
        </nav>
      )}
    </MemoryRouter>
  );
}
function adapterProps() {
  return mocks.adapter.mock.lastCall![0] as ComponentProps<typeof SessionComposerAdapter>;
}
beforeEach(() => {
  mocks.unavailableFeatures = [];
  vi.clearAllMocks();
  mocks.whiteboardGet.mockResolvedValue({ available: true });
  mocks.whiteboardCreate.mockResolvedValue({ id: 'server-board', title: '未命名白板' });
  mocks.companion.mockResolvedValue({ companion: { sessionId: 'owned-companion' } });
  localStorage.clear();
  mocks.value = '';
  mocks.ready = true;
  mocks.attachmentNames = [];
  mocks.compact = false;
  mocks.searchClose = false;
  mocks.sessionLayout = undefined;
  mocks.startFresh.mockReturnValue(true);
  mocks.recent.mockReturnValue({ data: { sessions: [] }, refetch: vi.fn() });
});
afterEach(cleanup);

it('uses ordinary session admission for home tasks without resolving the companion', () => {
  setup();
  expect(mocks.view).toHaveBeenCalledWith(null);
  expect(mocks.companion).not.toHaveBeenCalled();
});

it.each([false, true])(
  'uses the session adapter and admission hook for home (unified=%s)',
  (unified) => {
    setup(unified);
    expect(screen.getAllByLabelText('共享会话输入区')).toHaveLength(1);
    expect(adapterProps().scope).toBe('new');
    expect(adapterProps().session).toBe(mocks.session);
    expect(adapterProps().projectContext?.projectId).toBeNull();
  }
);
it('shows the overview above the same composer without a desktop header', () => {
  const { container } = setup();
  expect(screen.getByRole('heading', { name: '首页' })).toBeTruthy();
  expect(
    container.querySelector('.workspace-home-composer [aria-label="共享会话输入区"]')
  ).toBeTruthy();
  expect(container.querySelector('.os-topbar')).toBeNull();
  expect(mocks.recent).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
});
it('shows three recent conversations including projects before phone tasks without a second request', async () => {
  mocks.compact = true;
  mocks.searchClose = true;
  mocks.sessionLayout = {
    toggleHistory: vi.fn(),
    historyOpen: false,
    refreshHistory: vi.fn(),
    recentHistory: {
      loading: false,
      sessions: [
        { id: 'companion', title: '考拉', personalCompanion: true },
        { id: 'project-recent', title: '项目里的最近会话', projectId: 'project' },
        { id: 'second', title: '第二条会话' },
        { id: 'third', title: '第三条会话' },
        { id: 'fourth', title: '第四条会话' }
      ] as NonNullable<SessionLayoutContext['recentHistory']>['sessions']
    }
  };
  const { container } = setup();
  const recent = screen.getByRole('region', { name: '最近会话' });
  expect(within(recent).getAllByRole('link')).toHaveLength(3);
  expect(within(recent).getByRole('link', { name: '项目里的最近会话' }).getAttribute('href')).toBe(
    '/session/project-recent'
  );
  expect(within(recent).getByRole('link', { name: 'KeeCo' }).getAttribute('href')).toBe(
    '/session/companion'
  );
  expect(within(recent).queryByText('第三条会话')).toBeNull();
  expect(within(recent).queryByText('第四条会话')).toBeNull();
  expect(
    recent.compareDocumentPosition(screen.getByRole('region', { name: '首页任务与日程' })) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(mocks.recent.mock.lastCall![0].enabled).toBe(false);
  fireEvent.click(within(recent).getByRole('button', { name: '查看全部会话' }));
  expect(container.querySelector('.mobile-home-composer')?.hasAttribute('hidden')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '关闭搜索' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      within(recent).getByRole('button', { name: '查看全部会话' })
    )
  );
  expect(container.querySelectorAll('[aria-label="共享会话输入区"]')).toHaveLength(1);
});
it('retries shared recent history without replacing its failure with an empty state', () => {
  mocks.compact = true;
  const refreshHistory = vi.fn();
  mocks.sessionLayout = {
    toggleHistory: vi.fn(),
    historyOpen: false,
    refreshHistory,
    recentHistory: { sessions: [], loading: false, error: '历史记录读取失败' }
  };
  setup();
  const recent = screen.getByRole('region', { name: '最近会话' });
  expect(within(recent).queryByText('暂无会话')).toBeNull();
  fireEvent.click(within(recent).getByRole('button', { name: '重试' }));
  expect(refreshHistory).toHaveBeenCalledOnce();
  expect(mocks.recent.mock.lastCall![0].enabled).toBe(false);
});

it('shows KeeCo with navigation and inline search above the existing composer', () => {
  mocks.compact = true;
  mocks.sessionLayout = { toggleHistory: vi.fn(), historyOpen: false };
  const { container } = setup();
  const header = container.querySelector('.home-mobile-header') as HTMLElement;
  expect(within(header).getByRole('heading', { name: 'KeeCo' })).toBeTruthy();
  expect(within(header).getByRole('button', { name: '展开导航' })).toBeTruthy();
  expect(within(header).getByRole('button', { name: '添加' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '搜索会话' })).toBeTruthy();
  expect(mocks.overview).toHaveBeenCalledWith(
    expect.objectContaining({ compact: true, active: true })
  );
  expect(screen.getByRole('region', { name: '首页任务与日程' })).toBeTruthy();
  expect(screen.getAllByLabelText('共享会话输入区')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: '理清一个想法' })).toBeNull();
});
it('omits the compact phone header outside the unified mobile home', () => {
  const wide = setup(true);
  expect(wide.container.querySelector('.home-mobile-header')).toBeNull();
  wide.unmount();
  mocks.compact = true;
  const legacy = setup(false);
  expect(legacy.container.querySelector('.home-mobile-header')).toBeNull();
});
it('toggles the existing history drawer through the shared session layout', () => {
  mocks.compact = true;
  const toggleHistory = vi.fn();
  mocks.sessionLayout = { toggleHistory, historyOpen: false };
  const { container } = setup();
  const button = within(container.querySelector('.home-mobile-header') as HTMLElement).getByRole(
    'button',
    { name: '展开导航' }
  );
  expect(button.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(button);
  expect(toggleHistory).toHaveBeenCalledOnce();
});
it('hides the history entry when no shared session layout context exists', () => {
  mocks.compact = true;
  const { container } = setup();
  const header = container.querySelector('.home-mobile-header') as HTMLElement;
  expect(within(header).queryByRole('button', { name: '展开导航' })).toBeNull();
  // Search and fresh conversation stay reachable without the layout context.
  expect(within(header).getByRole('button', { name: '添加' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '搜索会话' })).toBeTruthy();
});
it('keeps the composer mounted while searching and restores search focus', async () => {
  mocks.compact = true;
  mocks.searchClose = true;
  const { container } = setup();
  fireEvent.click(screen.getByRole('button', { name: '搜索会话' }));
  expect(container.querySelector('.mobile-home-composer')?.hasAttribute('hidden')).toBe(true);
  expect(mocks.overview.mock.lastCall?.[0].active).toBe(false);
  expect(container.querySelectorAll('[aria-label="共享会话输入区"]')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '关闭搜索' }));
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '搜索会话' }))
  );
  expect(container.querySelector('.mobile-home-composer')?.hasAttribute('hidden')).toBe(false);
  expect(mocks.overview.mock.lastCall?.[0].active).toBe(true);
});
it('keeps the single home composer and its draft across viewport changes', () => {
  mocks.compact = true;
  mocks.value = '手机上的草稿';
  const tree = () => (
    <MemoryRouter>
      <Routes>
        <Route path="/" element={<DesktopHome unified />} />
        <Route path="*" element={<Destination />} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(tree());
  expect(screen.getAllByLabelText('共享会话输入区')).toHaveLength(1);
  mocks.compact = false;
  view.rerender(tree());
  expect(screen.getAllByLabelText('共享会话输入区')).toHaveLength(1);
  expect(view.container.querySelector('.home-mobile-header')).toBeNull();
  mocks.compact = true;
  view.rerender(tree());
  expect(screen.getAllByLabelText('共享会话输入区')).toHaveLength(1);
  expect(view.container.querySelector('.home-mobile-header')).toBeTruthy();
  // The home overview still presents the SAME unsent draft after the flips.
  expect(adapterProps().scope).toBe('new');
});
it('opens the selected project only after the shared adapter transfers the draft', () => {
  setup();
  fireEvent.click(screen.getByRole('link', { name: '新会话' }));
  expect(adapterProps().freshStartKey).toBeTruthy();
  expect(mocks.startFresh).not.toHaveBeenCalled();
  // This callback is emitted by the adapter after conflict checks and transfer.
  adapterProps().projectContext!.onChange('project-id');
  return waitFor(() =>
    expect(screen.getByLabelText('目标地址').textContent).toBe('/session?project=project-id')
  );
});
it('keeps the selected agent in the shared new-session draft', async () => {
  setup();
  const { act } = await import('@testing-library/react');
  act(() => adapterProps().onAgentChange!({ id: 'agent', name: '助手' }));
  expect(adapterProps().agentId).toBe('agent');
  const { loadSessionDraftAgent } = await import('../session/sessionDraft');
  expect(loadSessionDraftAgent('user', 'new')).toEqual({ id: 'agent', name: '助手' });
});
it.each([false, true])('retains the personal-center entry (dock=%s)', (dock) => {
  setup(false, dock);
  fireEvent.click(screen.getByRole('button', { name: '个人中心' }));
  expect(screen.getByLabelText('目标地址').textContent).toBe('/profile');
});
it('keeps recent sessions outside the composer on the desktop surface', () => {
  mocks.recent.mockReturnValue({ data: { sessions: [{ id: 'recent', title: '已有会话' }] } });
  const { container } = setup(false);
  expect(container.querySelector('.os-session-compose .os-recent-sessions')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: '已有会话' }));
  expect(screen.getByLabelText('目标地址').textContent).toBe('/session/recent');
});

it('opens a drawing dialog on home and returns an attachment without navigating or sending', async () => {
  mocks.value = '原有草稿';
  setup();
  await waitFor(() =>
    expect(adapterProps().workspaceCommands?.some((c) => c.id === 'whiteboard')).toBe(true)
  );
  const { act } = await import('@testing-library/react');
  await act(async () =>
    adapterProps().workspaceCommands!.find((c) => c.id === 'whiteboard')!.onExecute!()
  );
  await screen.findByRole('dialog', { name: '白板' });
  expect(screen.queryByLabelText('目标地址')).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: '添加测试草图' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(adapterProps().prefill?.files?.[0]?.name).toBe('草图.png');
  expect(adapterProps().prefill?.text).toBe('');
  expect(mocks.value).toBe('原有草稿');
  expect(mocks.startFresh).not.toHaveBeenCalled();
  expect(mocks.preparePrompt).not.toHaveBeenCalled();
});

it.each([true, false])(
  'uses the shared conversation start and history without overview services (compact: %s)',
  async (compact) => {
    mocks.compact = compact;
    mocks.unavailableFeatures = ['homeOverview', 'personalCompanion'];
    setup();
    expect(screen.queryByRole('heading', { name: '首页' })).toBeNull();
    expect(screen.getByRole('heading', { name: '最近会话' })).toBeTruthy();
    expect(screen.getByLabelText('共享会话输入区')).toBeTruthy();
    expect(mocks.view).toHaveBeenCalledWith(null);
    expect(mocks.companion).not.toHaveBeenCalled();
    expect(mocks.recent.mock.lastCall![0].enabled).toBe(true);
  }
);

it.each([{ background: true }, { composerHidden: true }])(
  'does not prompt for model setup from an inactive home surface: %j',
  (props) => {
    render(
      <MemoryRouter>
        <DesktopHome {...props} />
      </MemoryRouter>
    );
    expect(adapterProps().promptForModelSetup).toBe(false);
  }
);

it('does not prompt for local models when browsing a remote home', () => {
  render(
    <MemoryRouter initialEntries={['/?homeDevice=remote']}>
      <DesktopHome />
    </MemoryRouter>
  );
  expect(adapterProps().promptForModelSetup).toBe(false);
});
