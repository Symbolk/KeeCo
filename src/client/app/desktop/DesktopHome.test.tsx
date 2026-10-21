import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import type SessionComposerAdapter from '../session/SessionComposerAdapter';
import DesktopHome from './DesktopHome';

// The shell delegates all editing and submission to the real session adapter.
// Its upload, capability, approval and send contracts are exercised in
// SessionComposerAdapter.test.tsx; browser acceptance covers this composition.
const mocks = vi.hoisted(() => ({
  adapter: vi.fn(),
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
  login: vi.fn()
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
vi.mock('../session/useSessionView', () => ({ useSessionView: () => mocks.session }));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    status: 'authenticated',
    user: { id: 'user', accountId: 'account', name: '用户' }
  }),
  useAuthChallenge: () => ({ requestLogin: mocks.login })
}));
vi.mock('../../shared/agent/OfficePreview', () => ({
  OfficePreviewProvider: ({ children }: { children: import('react').ReactNode }) => children
}));
vi.mock('@tanstack/react-query', () => ({ useQuery: (options: unknown) => mocks.recent(options) }));
vi.mock('./SystemOverview', () => ({ SystemOverview: () => null }));
vi.mock('./WorkspaceSearch', () => ({ WorkspaceSearch: () => null }));
vi.mock('../session/SessionRecommendations', () => ({ SessionRecommendations: () => null }));
vi.mock('../../shared/hooks/useCompactViewport', () => ({ useCompactViewport: () => false }));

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
  vi.clearAllMocks();
  mocks.whiteboardGet.mockResolvedValue({ available: true });
  mocks.whiteboardCreate.mockResolvedValue({ id: 'server-board', title: '未命名白板' });
  localStorage.clear();
  mocks.value = '';
  mocks.ready = true;
  mocks.attachmentNames = [];
  mocks.startFresh.mockReturnValue(true);
  mocks.recent.mockReturnValue({ data: { sessions: [] }, refetch: vi.fn() });
});
afterEach(cleanup);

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
it('shows the introductory content above the same composer without a desktop header', () => {
  const { container } = setup();
  expect(screen.getByRole('heading', { name: '从一个想法开始' })).toBeTruthy();
  expect(
    container.querySelector('.workspace-home-composer [aria-label="共享会话输入区"]')
  ).toBeTruthy();
  expect(container.querySelector('.os-topbar')).toBeNull();
  expect(mocks.recent).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
});
it('asks the shared adapter to prepare an idea while preserving existing text', () => {
  mocks.value = '原来的草稿';
  setup();
  expect(screen.getByText('接着写，把想法慢慢展开。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '理清一个想法' }));
  expect(mocks.preparePrompt).toHaveBeenCalledWith('我有一个想法，想和你一起理一理：', true);
});
it('forwards the file tile to the shared upload flow without submitting', () => {
  mocks.attachmentNames = ['已有资料.txt'];
  setup();
  expect(screen.getByText('已选 1 份资料，可以继续添加。')).toBeTruthy();
  const input = screen.getByLabelText('首页选择资料');
  const click = vi.spyOn(input, 'click');
  fireEvent.click(screen.getByRole('button', { name: '读懂一份资料，选择文件' }));
  expect(click).toHaveBeenCalledOnce();
  const file = new File(['资料'], '资料.txt');
  fireEvent.change(input, { target: { files: [file] } });
  expect(mocks.addFiles).toHaveBeenCalledWith([file]);
});
it('opens the selected project only after the shared adapter transfers the draft', () => {
  setup();
  fireEvent.click(screen.getByRole('link', { name: '新会话' }));
  expect(mocks.startFresh).toHaveBeenCalledOnce();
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
