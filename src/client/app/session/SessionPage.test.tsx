vi.mock('@keeco/components/advanced/CodeEditor', () => ({ default: () => null }));
import {
  act,
  cleanup,
  fireEvent,
  render as renderView,
  screen,
  waitFor
} from '@testing-library/react';
import type { SessionCreationView, SessionOptimizationView } from '@keeco/contracts';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { initialSessionViewState } from './sessionReducer';
import type { UseSessionViewResult } from './useSessionView';

const mocks = vi.hoisted(() => ({
  view: {} as UseSessionViewResult,
  useView: vi.fn(),
  creations: [] as SessionCreationView[],
  optimizations: [] as SessionOptimizationView[],
  decideCreation: vi.fn(),
  restore: vi.fn(),
  recover: vi.fn(),
  fork: vi.fn(),
  archive: vi.fn(),
  refreshHistory: vi.fn()
}));
vi.mock('./useSessionCreators', () => ({
  useSessionCreators: () => ({
    creations: mocks.creations,
    commands: [],
    onDecision: mocks.decideCreation
  })
}));
vi.mock('./useSessionOptimizations', () => ({
  useSessionOptimizations: () => ({
    jobs: mocks.optimizations,
    action: vi.fn(),
    decide: vi.fn()
  })
}));
vi.mock('./useSessionView', () => ({
  useSessionView: (...args: unknown[]) => {
    mocks.useView(...args);
    return mocks.view;
  }
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { id: 'owner' }, status: 'authenticated' }),
  useAuthChallenge: () => ({ requestLogin: vi.fn() })
}));
vi.mock('@keeco/components/advanced/DesktopWindowContext', () => ({
  useDesktopWindow: () => null
}));
vi.mock('react-router-dom', async (original) => ({
  ...(await original<typeof import('react-router-dom')>()),
  useOutletContext: () => ({
    historyOpen: true,
    toggleHistory: vi.fn(),
    refreshHistory: mocks.refreshHistory
  })
}));
vi.mock('./sessionApi', () => ({
  archiveSession: mocks.archive,
  restoreSession: mocks.restore,
  recoverSessionConversation: mocks.recover,
  forkSession: mocks.fork,
  answerSessionQuestions: vi.fn(),
  decideRunApproval: vi.fn(),
  compactSessionContext: vi.fn()
}));
vi.mock('./SessionComposerAdapter', () => ({
  default: ({
    locked,
    agentId,
    showStart,
    onAgentChange,
    prefill
  }: {
    locked: boolean;
    agentId?: string;
    showStart?: boolean;
    onAgentChange: (agent: { id: string; name: string } | undefined) => void;
    prefill?: {
      text: string;
      skillReference?: { skillId: string; revisionId: string; name: string };
    };
  }) => (
    <>
      {showStart ? <p>新会话欢迎区</p> : null}
      <span>{locked ? '输入已锁定' : '可以输入'}</span>
      <output aria-label="下一轮智能体">{agentId}</output>
      <output aria-label="会话带入内容">{JSON.stringify(prefill)}</output>
      <button onClick={() => onAgentChange({ id: 'published-agent', name: '已发布智能体' })}>
        选择智能体
      </button>
      <button onClick={() => onAgentChange(undefined)}>取消智能体</button>
    </>
  )
}));
vi.mock('./SessionTimeline', () => ({
  default: ({ onRestore }: { onRestore?: (seq: number) => void }) => (
    <>
      <p>既有正文</p>
      {onRestore ? <button onClick={() => onRestore(2)}>回到此检查点</button> : null}
    </>
  )
}));
vi.mock('./InputQueue', () => ({ default: () => null }));
vi.mock('./ArtifactPane', () => ({ default: () => null }));
vi.mock('./ParticipantPane', () => ({ default: () => null }));
vi.mock('./GoalPane', () => ({ default: () => null }));
vi.mock('./ForkPane', () => ({ default: () => null }));
import SessionPage from './SessionPage';

function render(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderView(ui, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  });
}

beforeEach(() => {
  mocks.creations = [];
  mocks.optimizations = [];
  mocks.view = {
    inheritedMessages: [],
    showForkOrigin: false,
    state: {
      ...initialSessionViewState,
      status: 'ready',
      role: 'owner',
      session: {
        id: 'session-one',
        title: '原名称',
        lifecycle: 'open',
        revision: 7,
        controlRevision: 0,
        policyRevision: 1,
        stopEpoch: 0,
        mainRunId: null,
        createdAt: '',
        updatedAt: ''
      }
    },
    rename: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn().mockResolvedValue(undefined)
  } as unknown as UseSessionViewResult;
  mocks.restore.mockResolvedValue({ lifecycle: 'open', revision: 8 });
  mocks.archive.mockResolvedValue({ lifecycle: 'archived', revision: 8 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});
const open = () =>
  render(
    <MemoryRouter initialEntries={['/session/session-one']}>
      <Routes>
        <Route path="/session/:sessionId" element={<SessionPage />} />
        <Route path="/session" element={<p>新会话入口</p>} />
      </Routes>
    </MemoryRouter>
  );
async function menu() {
  fireEvent.click(screen.getByRole('button', { name: '会话操作' }));
}

it('puts project assignment in the top menu and opens the existing removal dialog', async () => {
  mocks.view.state.session!.projectId = 'project';
  open();
  expect(screen.queryByRole('button', { name: '移动会话' })).toBeNull();
  expect(screen.getByRole('button', { name: '切换项目会话' })).toBeTruthy();
  await menu();
  expect(await screen.findByRole('menuitem', { name: '移动到其他项目' })).toBeTruthy();
  fireEvent.click(screen.getByRole('menuitem', { name: '移出项目' }));
  expect(await screen.findByRole('dialog', { name: '移出项目' })).toBeTruthy();
});

it('disables project moves while submitting and hides them from viewers', async () => {
  mocks.view.submitting = true;
  const view = open();
  await menu();
  expect(
    (await screen.findByRole('menuitem', { name: '添加到项目' })).getAttribute('aria-disabled')
  ).toBe('true');
  view.unmount();
  mocks.view.state.role = 'viewer';
  open();
  await menu();
  expect(screen.queryByRole('menuitem', { name: '添加到项目' })).toBeNull();
});

it('opens a new conversation with the welcome composer instead of an empty timeline', () => {
  mocks.view.state.session = null;
  render(
    <MemoryRouter initialEntries={['/session']}>
      <Routes>
        <Route path="/session" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByText('新会话欢迎区')).toBeTruthy();
  expect(screen.queryByText('既有正文')).toBeNull();
  expect(screen.getByText('可以输入')).toBeTruthy();
});

it('keeps existing conversations on their timeline without homepage scenarios', () => {
  open();
  expect(screen.getByText('既有正文')).toBeTruthy();
  expect(screen.queryByText('新会话欢迎区')).toBeNull();
});

it.each(['/session', '/session/current'])(
  'opens a recommendation as an editable draft at %s',
  (path) => {
    if (path === '/session') mocks.view.state.session = null;
    render(
      <MemoryRouter initialEntries={[path + '#continue=' + encodeURIComponent('整理下周安排')]}>
        <Routes>
          <Route path={path} element={<SessionPage />} />
        </Routes>
      </MemoryRouter>
    );
    expect(JSON.parse(screen.getByLabelText('会话带入内容').textContent!)).toMatchObject({
      text: '整理下周安排'
    });
  }
);

it('carries a pinned skill into a new session when no artifact reference exists', () => {
  mocks.view.state.session = null;
  const skill = { skillId: 'skill-one', revisionId: 'revision-two', name: '材料摘要' };
  render(
    <MemoryRouter initialEntries={[{ pathname: '/session', state: { launchSkill: skill } }]}>
      <Routes>
        <Route path="/session" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>
  );
  expect(JSON.parse(screen.getByLabelText('会话带入内容').textContent!)).toMatchObject({
    text: '',
    skillReference: skill
  });
});

it('carries a launch prompt into a new session when no artifact reference exists', () => {
  mocks.view.state.session = null;
  render(
    <MemoryRouter initialEntries={[{ pathname: '/session', state: { launchPrompt: '整理材料' } }]}>
      <Routes>
        <Route path="/session" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>
  );
  expect(JSON.parse(screen.getByLabelText('会话带入内容').textContent!)).toMatchObject({
    text: '整理材料'
  });
});

it('changes the next-turn agent in the current session without discarding its timeline', () => {
  open();
  fireEvent.click(screen.getByRole('button', { name: '选择智能体' }));
  expect(screen.getByLabelText('下一轮智能体').textContent).toBe('published-agent');
  expect(screen.getByText('既有正文')).toBeTruthy();
  expect(screen.queryByText('新会话入口')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '取消智能体' }));
  expect(screen.getByLabelText('下一轮智能体').textContent).toBe('');
});

it('saves a renamed title through the session owner and refreshes history', async () => {
  open();
  await menu();
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名会话' }));
  fireEvent.change(screen.getByRole('textbox', { name: '会话名称' }), {
    target: { value: ' 新名称 ' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存名称' }));
  await waitFor(() => expect(mocks.view.rename).toHaveBeenCalledWith('新名称'));
  expect(mocks.refreshHistory).toHaveBeenCalledOnce();
  expect(screen.getByText('既有正文')).toBeTruthy();
});

it('shows regenerated titles and refreshes history on each live title change', () => {
  vi.useFakeTimers();
  mocks.view.state.session!.title = '新的会话';
  const page = () => (
    <MemoryRouter initialEntries={['/session/session-one']}>
      <Routes>
        <Route path="/session/:sessionId" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(page());
  expect(screen.getByRole('heading').textContent).toBe('新的会话');
  expect(mocks.refreshHistory).not.toHaveBeenCalled();
  for (const [index, title] of ['季度复盘', '季度收入与成本复盘'].entries()) {
    mocks.view.state = {
      ...mocks.view.state,
      session: { ...mocks.view.state.session!, title, revision: 8 + index }
    };
    view.rerender(page());
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    expect(screen.getByRole('heading').textContent).not.toBe(title);
    act(() => vi.advanceTimersByTime(35));
    expect(screen.getByRole('heading').textContent).toBe('季');
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole('heading').textContent).toBe(title);
    expect(mocks.refreshHistory).toHaveBeenCalledTimes(index + 1);
  }
});

it('keeps a rejected rename draft open instead of presenting it as saved', async () => {
  vi.mocked(mocks.view.rename).mockRejectedValueOnce(new Error('revision_conflict'));
  open();
  await menu();
  fireEvent.click(await screen.findByRole('menuitem', { name: '重命名会话' }));
  fireEvent.change(screen.getByRole('textbox', { name: '会话名称' }), {
    target: { value: '保留草稿' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存名称' }));
  expect((await screen.findByRole('alert')).textContent).toContain('名称未保存');
  expect((screen.getByRole('textbox', { name: '会话名称' }) as HTMLInputElement).value).toBe(
    '保留草稿'
  );
  expect(mocks.refreshHistory).not.toHaveBeenCalled();
});

it('archives an idle session through its current revision', async () => {
  open();
  await menu();
  fireEvent.click(await screen.findByRole('menuitem', { name: '归档会话' }));
  expect(mocks.archive).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '归档会话' }));
  expect(await screen.findByText('新会话入口')).toBeTruthy();
  expect(mocks.archive).toHaveBeenCalledWith('session-one', 7);
});

it('restores the same archived session and refreshes its authoritative state', async () => {
  mocks.view.state.session!.lifecycle = 'archived';
  open();
  await menu();
  expect(screen.getByText('输入已锁定')).toBeTruthy();
  fireEvent.click(await screen.findByRole('menuitem', { name: '恢复会话' }));
  await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith('session-one', 7));
  expect(mocks.view.refresh).toHaveBeenCalledOnce();
  expect(mocks.refreshHistory).toHaveBeenCalledOnce();
  expect(screen.getByText('既有正文')).toBeTruthy();
});

it('hides owner-only lifecycle edits from a viewer', async () => {
  mocks.view.state.role = 'viewer';
  open();
  await menu();
  expect(screen.queryByRole('menuitem', { name: '重命名会话' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: '归档会话' })).toBeNull();
  expect(screen.queryByRole('menuitem', { name: '恢复会话' })).toBeNull();
});

it('confirms recovery in this session and never creates a branch', async () => {
  mocks.recover.mockResolvedValue({
    id: 'recovery-one',
    inputSeq: 2,
    draft: { text: '原消息', attachmentVersionIds: [], runtimeMode: null }
  });
  open();
  fireEvent.click(screen.getByRole('button', { name: '回到此检查点' }));
  expect(screen.getByText(/文件以及工具已经产生的影响不会撤销/)).toBeTruthy();
  expect(mocks.recover).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^取\s*消$/ }));
  expect(mocks.recover).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '回到此检查点' }));
  fireEvent.click(screen.getByRole('button', { name: '回到检查点' }));
  await waitFor(() =>
    expect(mocks.recover).toHaveBeenCalledWith('session-one', {
      inputSeq: 2,
      expectedRevision: 7,
      expectedControlRevision: 0,
      expectedPolicyRevision: 1,
      expectedEventHead: mocks.view.state.eventHead
    })
  );
  await waitFor(() => expect(mocks.view.refresh).toHaveBeenCalled());
  expect(mocks.fork).not.toHaveBeenCalled();
  expect(screen.getByText('既有正文')).toBeTruthy();
});

it('keeps the recovery error visible and never forks when a checkpoint is stale', async () => {
  mocks.recover.mockRejectedValue(new Error('会话已变化，请刷新后重新选择检查点。'));
  open();
  fireEvent.click(screen.getByRole('button', { name: '回到此检查点' }));
  fireEvent.click(screen.getByRole('button', { name: '回到检查点' }));
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    '会话已变化，请刷新后重新选择检查点。'
  );
  expect(mocks.fork).not.toHaveBeenCalled();
});

vi.mock('./ArtifactCard', () => ({ ArtifactCard: () => <span>会话文件</span> }));

it('automatically shows existing and newly produced files, while keeping ordinary revisions collapsed after dismissal', async () => {
  const putFile = (resourceId: string, versionRef: string) => {
    const itemId = `${resourceId}:${versionRef}`;
    mocks.view.state = {
      ...mocks.view.state,
      items: {
        ...mocks.view.state.items,
        [itemId]: {
          itemId,
          sessionId: 'session-one',
          kind: 'artifact_version',
          parentItemId: null,
          revision: 1,
          throughCursor: 'cursor',
          audience: 'members',
          payload: { resourceId, versionRef }
        }
      },
      itemOrder: [...mocks.view.state.itemOrder, itemId]
    };
  };
  const page = () => (
    <MemoryRouter initialEntries={['/session/session-one']}>
      <Routes>
        <Route path="/session/:sessionId" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>
  );
  putFile('file-one', 'v1');
  const view = render(page());
  expect(await screen.findByRole('region', { name: '产物与变更' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起产物与变更' }));
  expect(screen.queryByRole('region', { name: '产物与变更' })).toBeNull();
  putFile('file-one', 'v2');
  view.rerender(page());
  expect(screen.queryByRole('region', { name: '产物与变更' })).toBeNull();
  putFile('file-two', 'v1');
  view.rerender(page());
  expect(await screen.findByRole('region', { name: '产物与变更' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '切换产物与变更' }).textContent).toBe('');
});

const authoringPage = () => (
  <MemoryRouter initialEntries={['/session/session-one']}>
    <Routes>
      <Route path="/session/:sessionId" element={<SessionPage />} />
    </Routes>
  </MemoryRouter>
);
it('places creation results in the shared right panel even without files', async () => {
  const job: SessionCreationView = {
    id: 'creation-one',
    command: 'skill-creator',
    state: 'awaiting_confirmation',
    version: 1,
    artifacts: [
      {
        key: 'skill',
        kind: 'skill',
        entityId: 'skill-one',
        name: '中文摘要',
        summary: '整理摘要',
        instruction: '中文总结',
        dependencies: [],
        tests: []
      }
    ],
    confirmation: {
      id: 'confirmation-one',
      digest: 'digest',
      expiresAt: '2099-01-01T00:00:00Z',
      accepted: false
    }
  };
  mocks.creations = [job];
  const view = render(authoringPage());
  const panel = await screen.findByRole('region', { name: '产物与变更' });
  expect(panel.contains(screen.getByRole('region', { name: '本次对话的创建结果' }))).toBe(true);
  expect(document.querySelector('.sess-conversation .sess-creations')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '确认发布' }));
  expect(mocks.decideCreation).toHaveBeenCalledWith(job, 'publish');
  fireEvent.click(screen.getByRole('button', { name: '收起产物与变更' }));
  mocks.creations = [{ ...job, version: 2 }];
  view.rerender(authoringPage());
  expect(screen.queryByRole('region', { name: '产物与变更' })).toBeNull();
  mocks.creations = [{ ...job, confirmation: { ...job.confirmation!, id: 'confirmation-two' } }];
  view.rerender(authoringPage());
  expect(await screen.findByRole('region', { name: '产物与变更' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起产物与变更' }));
  mocks.creations = [{ ...job, confirmation: undefined, state: 'draft' }];
  view.rerender(authoringPage());
  expect(screen.queryByRole('region', { name: '产物与变更' })).toBeNull();
});
it('does not expose cached authoring results after access is revoked', () => {
  mocks.creations = [
    { id: 'creation-one', command: 'skill-creator', state: 'draft', version: 1, artifacts: [] }
  ];
  mocks.view.state.connection = 'revoked';
  render(authoringPage());
  expect(screen.queryByRole('region', { name: '本次对话的创建结果', hidden: true })).toBeNull();
  expect(screen.queryByRole('button', { name: '切换产物与变更' })).toBeNull();
});

it('keeps optimizer configuration in the shared panel across collapse and reopens for a new review', async () => {
  const job: SessionOptimizationView = {
    id: 'optimization-one',
    kind: 'skill',
    version: 1,
    state: 'collecting',
    origin: { requirement: '优化中文摘要' },
    budget: { maxIterations: 2, maxModelCalls: 50, maxTokens: 500000, maxWallTimeMs: 120000 },
    usage: { calls: 0, tokens: 0, reservedTokens: 0, unknownCalls: 0 },
    candidates: [],
    cancelRequested: false
  };
  mocks.optimizations = [job];
  const view = render(authoringPage());
  const panel = await screen.findByRole('region', { name: '产物与变更' });
  expect(panel.contains(screen.getByRole('region', { name: '会话优化任务' }))).toBe(true);
  expect(document.querySelector('.sess-conversation .sess-optimizations')).toBeNull();
  const budget = screen.getByLabelText('候选数');
  fireEvent.change(budget, { target: { value: '3' } });
  fireEvent.click(screen.getByRole('button', { name: '收起产物与变更' }));
  mocks.optimizations = [{ ...job, version: 2 }];
  view.rerender(authoringPage());
  expect(screen.queryByRole('region', { name: '产物与变更' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '切换产物与变更' }));
  expect(screen.getByLabelText('候选数')).toHaveProperty('value', '3');
  fireEvent.click(screen.getByRole('button', { name: '收起产物与变更' }));
  mocks.optimizations = [
    {
      ...job,
      state: 'reviewing',
      review: { id: 'review-one', digest: 'digest', expiresAt: '2099-01-01T00:00:00Z' }
    }
  ];
  view.rerender(authoringPage());
  expect(await screen.findByRole('region', { name: '产物与变更' })).toBeTruthy();
});

it('keeps Office files and the composer in one workspace and binds its session from the URL', async () => {
  render(
    <MemoryRouter initialEntries={['/office?sessionId=session-one']}>
      <Routes>
        <Route path="/office" element={<SessionPage workspace="office" />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByText('可以输入')).toBeTruthy();
  await screen.findByRole('tab', { name: '新标签页' });
  expect(mocks.useView).toHaveBeenCalledWith(
    'session-one',
    expect.objectContaining({ scope: 'office' })
  );
  const before = screen.getByRole('tab', { name: '新标签页' });
  const options = mocks.useView.mock.lastCall![1] as { onCreated: (id: string) => void };
  await act(async () => options.onCreated('session-created'));
  expect(mocks.useView).toHaveBeenLastCalledWith(
    'session-created',
    expect.objectContaining({ scope: 'office' })
  );
  expect(screen.getByRole('tab', { name: '新标签页' })).toBe(before);
});
