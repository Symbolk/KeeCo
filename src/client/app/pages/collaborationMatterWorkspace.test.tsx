import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationMatterWorkspace } from './collaborationMatterWorkspace';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  matters: vi.fn(),
  create: vi.fn(),
  capture: vi.fn(),
  bind: vi.fn(),
  unbind: vi.fn(),
  bindGoal: vi.fn(),
  memory: vi.fn(),
  readMemory: vi.fn(),
  goalBindings: vi.fn()
}));

vi.mock('@tlaic/shared/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/api')>();
  return { ...actual, mattersApi: { ...actual.mattersApi, memory: mocks.readMemory } };
});

vi.mock('@tlaic/shared/hooks', () => ({
  useCollaborationMatterContext: mocks.context,
  useMatters: mocks.matters,
  useCaptureMatter: () => ({ isPending: false, mutateAsync: mocks.capture }),
  useCreateMatter: () => ({ isPending: false, mutateAsync: mocks.create }),
  useUpdateMatterMemory: () => ({ isPending: false, mutateAsync: mocks.memory }),
  useBindCollaborationMatter: () => ({ isPending: false, mutateAsync: mocks.bind }),
  useUnbindCollaborationMatter: () => ({ isPending: false, mutateAsync: mocks.unbind }),
  useBindMatterGoal: () => ({ isPending: false, mutateAsync: mocks.bindGoal }),
  useMatterGoalBindings: mocks.goalBindings
}));

vi.mock('./MatterDetails', () => ({
  MatterDetails: ({ matterId, onBack }: { matterId: string; onBack: () => void }) => (
    <section aria-label="事项详情">
      <output aria-label="当前事项">{matterId}</output>
      <button type="button" onClick={onBack}>
        返回事项列表
      </button>
    </section>
  )
}));

function renderWorkspace() {
  render(
    <AntdApp>
      <CollaborationMatterWorkspace collaborationId="collaboration-1" currentUserId="user-1" />
    </AntdApp>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  mocks.capture.mockReset();
  mocks.context.mockReturnValue({
    data: { collaborationId: 'collaboration-1', mode: 'free', matters: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn()
  });
  mocks.matters.mockReturnValue({
    data: { data: [] },
    isLoading: false,
    error: null
  });
  mocks.create.mockReset();
  mocks.memory.mockReset();
  mocks.readMemory.mockReset();
  mocks.bind.mockReset();
  mocks.unbind.mockReset();
  mocks.bindGoal.mockReset();
  mocks.goalBindings.mockReturnValue({
    data: { data: [] },
    isLoading: false,
    error: null
  });
});

afterEach(() => cleanup());

/** Row actions and board actions live in overflow menus, so tests open them. */
function openMatterMenu(title: string) {
  fireEvent.click(screen.getByRole('button', { name: `${title} 的更多操作` }));
  return screen.getByRole('menu');
}

function openBoardMenu() {
  fireEvent.click(screen.getByRole('button', { name: '更多事项操作' }));
  return screen.getByRole('menu');
}

describe('CollaborationMatterWorkspace', () => {
  it.each([
    { state: 'draft', readiness: 'exploratory', owner: 'user-1' },
    { state: 'active', readiness: 'needs_goal', owner: 'user-1' },
    { state: 'completed', readiness: 'not_applicable', owner: 'user-1' },
    { state: 'active', readiness: 'ready', owner: 'another-member' }
  ])('uses accessible $state matters as background without a Goal ($owner)', (item) => {
    mocks.context.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        matters: [
          {
            matter: {
              matterId: 'matter-1',
              title: '原发布文档',
              description: '继续原文档',
              kind: 'general',
              state: item.state,
              accountableOwner: { type: 'human', id: item.owner },
              businessObjectRefs: [],
              factRevision: 2,
              rowVersion: 4
            },
            binding: { bindingId: 'link-1' },
            purposeReadiness: item.readiness
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.goalBindings.mockReturnValue({
      data: { data: [] },
      isLoading: true,
      error: new Error('目标暂时不可读')
    });
    const onRunContextChange = vi.fn();
    const view = (selected: boolean) => (
      <AntdApp>
        <CollaborationMatterWorkspace
          collaborationId="collaboration-1"
          currentUserId="user-1"
          onRunContextChange={onRunContextChange}
          selectedRunContext={selected ? { matterId: 'matter-1', referenceOnly: true } : undefined}
        />
      </AntdApp>
    );
    const rendered = render(view(false));
    fireEvent.click(
      within(openMatterMenu('原发布文档')).getByRole('menuitem', { name: '参考此事项' })
    );
    expect(mocks.goalBindings).toHaveBeenLastCalledWith('matter-1', { enabled: false });
    expect(
      screen.getByText('将事项的背景、记忆与可核验成果作为本轮参考，无需先关联执行目标。')
    ).toBeTruthy();
    expect(screen.queryByText('目标约定暂时无法读取，请稍后重试。')).toBeNull();
    if (item.owner !== 'user-1' || item.state !== 'active') {
      expect((screen.getByRole('radio', { name: '推进目标' }) as HTMLInputElement).disabled).toBe(
        true
      );
    }
    expect((screen.getByRole('button', { name: '用于下一轮' }) as HTMLButtonElement).disabled).toBe(
      false
    );
    fireEvent.click(screen.getByRole('button', { name: '用于下一轮' }));
    expect(onRunContextChange).toHaveBeenCalledWith({ matterId: 'matter-1', referenceOnly: true });
    rendered.rerender(view(true));
    expect(screen.getByText('原发布文档 · 参考背景')).toBeTruthy();
    expect(screen.queryByText(/事实 v/)).toBeNull();
    expect(mocks.bindGoal).not.toHaveBeenCalled();
  });

  it('opens the requested matter, follows a new selection and returns to the list', () => {
    const onChange = vi.fn();
    const view = (matterId?: string) => (
      <AntdApp>
        <CollaborationMatterWorkspace
          collaborationId="collaboration-1"
          detailSelection={{ matterId, onChange }}
        />
      </AntdApp>
    );
    const rendered = render(view('matter-1'));
    expect(screen.getByLabelText('当前事项').textContent).toBe('matter-1');
    rendered.rerender(view('matter-2'));
    expect(screen.getByLabelText('当前事项').textContent).toBe('matter-2');
    fireEvent.click(screen.getByRole('button', { name: '返回事项列表' }));
    expect(onChange).toHaveBeenCalledWith(undefined);
    rendered.rerender(view());
    expect(screen.queryByLabelText('事项详情')).toBeNull();
    expect(screen.getByLabelText('关联事项')).toBeTruthy();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.bind).not.toHaveBeenCalled();
    expect(mocks.memory).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'prepares a reviewable Matter with direct result entry=%s and persists its source and memory',
    async (captureInitially) => {
      mocks.capture.mockResolvedValue({
        matter: { matterId: 'captured-matter', title: '核验事务原子性' },
        goalOutcome: 'pending'
      });
      mocks.bind.mockResolvedValue({ bindingId: 'source-link' });
      mocks.memory.mockResolvedValue({ revision: 1 });
      render(
        <AntdApp>
          <CollaborationMatterWorkspace
            collaborationId="collaboration-1"
            captureInitially={captureInitially}
            currentRun={{
              runId: 'run-1',
              status: 'succeeded',
              goal: {
                id: 'goal-1',
                title: '核验事务原子性',
                outcome: '形成可追溯的核验记录',
                successCriteria: ['保留官方资料链接']
              },
              result: {
                answer:
                  '已核验结论及来源 https://www.postgresql.org/docs/current/tutorial-transactions.html'
              }
            }}
          />
        </AntdApp>
      );
      if (!captureInitially) {
        fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
        fireEvent.click(screen.getByRole('button', { name: '从本轮结果整理' }));
      }
      await waitFor(() =>
        expect((screen.getByRole('textbox', { name: '事项标题' }) as HTMLInputElement).value).toBe(
          '核验事务原子性'
        )
      );
      expect(
        (screen.getByRole('textbox', { name: '持续记忆' }) as HTMLTextAreaElement).value
      ).toContain('已核验结论及来源');
      expect(mocks.create).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: '创建并关联' }));
      await waitFor(() =>
        expect(mocks.capture).toHaveBeenCalledWith(
          expect.objectContaining({
            collaborationId: 'collaboration-1',
            sourceRunId: 'run-1',
            title: '核验事务原子性',
            memory:
              '已核验结论及来源 https://www.postgresql.org/docs/current/tutorial-transactions.html'
          })
        )
      );
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.bind).not.toHaveBeenCalled();
      expect(mocks.memory).not.toHaveBeenCalled();
      expect((await screen.findByLabelText('当前事项')).textContent).toBe('captured-matter');
      // The board keeps the list and the detail pane side by side; the newly
      // captured matter is selected in the detail pane rather than replacing
      // the whole workspace.
      expect(screen.getByLabelText('事项列表')).toBeTruthy();
      expect(screen.getByLabelText('事项详情')).toBeTruthy();
    }
  );

  it('replays the exact request after a timeout and a page remount', async () => {
    mocks.capture
      .mockRejectedValueOnce(new Error('响应超时'))
      .mockResolvedValueOnce({ matter: { matterId: 'created-once' }, goalOutcome: 'pending' });
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
    fireEvent.change(screen.getByRole('textbox', { name: '事项标题' }), {
      target: { value: '待核验事项' }
    });
    fireEvent.click(screen.getByRole('button', { name: '创建并关联' }));
    await screen.findByText('响应超时');
    const submitted = mocks.capture.mock.calls[0][0];
    cleanup();
    renderWorkspace();
    expect((screen.getByRole('textbox', { name: '事项标题' }) as HTMLInputElement).value).toBe(
      '待核验事项'
    );
    expect((screen.getByRole('textbox', { name: '事项标题' }) as HTMLInputElement).disabled).toBe(
      true
    );
    fireEvent.click(screen.getByRole('button', { name: '创建并关联' }));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(2));
    expect(mocks.capture.mock.calls[1][0]).toEqual(submitted);
    expect((await screen.findByLabelText('当前事项')).textContent).toBe('created-once');
    expect(sessionStorage.length).toBe(0);
  });

  it('never turns a failed result into settled memory or replaces a user draft', () => {
    render(
      <AntdApp>
        <CollaborationMatterWorkspace
          collaborationId="collaboration-1"
          currentRun={{
            runId: 'failed-run',
            status: 'failed',
            goal: { id: 'goal-1', title: '模型生成的标题', outcome: '', successCriteria: [] },
            result: { answer: '没有真正执行的结果' }
          }}
        />
      </AntdApp>
    );
    fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
    fireEvent.change(screen.getByRole('textbox', { name: '事项标题' }), {
      target: { value: '人工填写的标题' }
    });
    fireEvent.click(screen.getByRole('button', { name: '从本轮结果整理' }));
    expect((screen.getByRole('textbox', { name: '事项标题' }) as HTMLInputElement).value).toBe(
      '人工填写的标题'
    );
    expect((screen.getByRole('textbox', { name: '持续记忆' }) as HTMLTextAreaElement).value).toBe(
      ''
    );
  });

  it('retains the reviewed draft and prevents double submission while saving', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    mocks.capture.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
    fireEvent.change(screen.getByRole('textbox', { name: '事项标题' }), {
      target: { value: '核验事项' }
    });
    fireEvent.change(screen.getByRole('textbox', { name: '持续记忆' }), {
      target: { value: '已核对的结论' }
    });
    fireEvent.click(screen.getByRole('button', { name: '创建并关联' }));
    await waitFor(() => expect(mocks.capture).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: '创建并关联' }));
    expect(mocks.capture).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('textbox', { name: '持续记忆' }) as HTMLTextAreaElement).value).toBe(
      '已核对的结论'
    );
    resolve({ matter: { matterId: 'single-matter' }, goalOutcome: 'pending' });
    await screen.findByLabelText('当前事项');
  });
  it('keeps a collaboration valid in free mode', () => {
    renderWorkspace();

    expect(screen.getByText('当前会话未关联事项')).toBeTruthy();
    expect(screen.getByText(/不必先创建事项/)).toBeTruthy();
    expect(within(openBoardMenu()).getByRole('menuitem', { name: '绑定已有事项' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '新建事项' })).toBeTruthy();
    expect(screen.queryByLabelText('事项详情面板')).toBeNull();
  });

  it('keeps the board as a full list until a matter is opened', () => {
    mocks.context.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        matters: ['matter-1', 'matter-2'].map((matterId) => ({
          matter: {
            matterId,
            kind: 'general',
            title: `事项 ${matterId}`,
            description: '',
            factRevision: 1,
            accountableOwner: { type: 'human', id: 'user-1' },
            businessObjectRefs: [],
            state: 'active',
            rowVersion: 1
          },
          binding: { bindingId: `link-${matterId}` },
          purposeReadiness: 'ready'
        }))
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    const onChange = vi.fn();
    render(
      <AntdApp>
        <CollaborationMatterWorkspace
          collaborationId="collaboration-1"
          currentUserId="user-1"
          detailSelection={{ onChange }}
        />
      </AntdApp>
    );

    expect(screen.getByText('事项 matter-1')).toBeTruthy();
    expect(screen.getByText('事项 matter-2')).toBeTruthy();
    expect(screen.queryByLabelText('事项详情面板')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '事项 matter-2' }));
    expect(onChange).toHaveBeenCalledWith('matter-2');
  });

  it('saves an independent draft and collaboration in one command', async () => {
    mocks.capture.mockResolvedValue({
      matter: { matterId: 'matter-1', title: '质量异常' },
      goalOutcome: 'pending'
    });
    renderWorkspace();
    fireEvent.click(screen.getByRole('button', { name: '新建事项' }));
    fireEvent.change(screen.getByRole('textbox', { name: '事项标题' }), {
      target: { value: '质量异常' }
    });
    fireEvent.change(screen.getByRole('textbox', { name: '事项说明' }), {
      target: { value: '四小时内完成临时遏制' }
    });
    fireEvent.click(screen.getByRole('button', { name: '创建并关联' }));
    await waitFor(() =>
      expect(mocks.capture).toHaveBeenCalledWith(
        expect.objectContaining({
          collaborationId: 'collaboration-1',
          title: '质量异常',
          description: '四小时内完成临时遏制',
          requestKey: expect.any(String)
        })
      )
    );
    expect(mocks.bind).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('pins the current durable goal checkpoint only when the user chooses it', async () => {
    mocks.context.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        mode: 'matter_selected',
        matters: [
          {
            matter: {
              matterId: 'matter-1',
              kind: 'general',
              title: '质量异常',
              description: '',
              factRevision: 1,
              accountableOwner: { type: 'human', id: 'user-1' },
              businessObjectRefs: [],
              policyRefs: [],
              closurePolicyRef: 'closure:manual-review',
              state: 'active',
              rowVersion: 1,
              createdAt: '2026-09-01T10:00:00Z',
              updatedAt: '2026-09-01T10:00:00Z'
            },
            binding: {
              bindingId: 'matter-link-1',
              collaborationId: 'collaboration-1',
              matterId: 'matter-1',
              createdBy: { type: 'human', id: 'user-1' },
              createdAt: '2026-09-01T10:00:00Z'
            },
            purposeReadiness: 'needs_goal'
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    mocks.bindGoal.mockResolvedValue({ bindingId: 'goal-binding-1' });
    render(
      <AntdApp>
        <CollaborationMatterWorkspace
          collaborationId="collaboration-1"
          currentUserId="user-1"
          currentRun={{
            runId: 'run-1',
            goal: {
              id: 'goal-1',
              title: '完成临时遏制',
              outcome: '缺陷不再流出',
              successCriteria: ['完成隔离']
            },
            goalProgress: {
              id: 'goal-1',
              sourceRunId: 'runtime-run-1',
              revision: 2,
              version: 4,
              state: 'active',
              title: '完成临时遏制',
              tasks: [],
              accepted: 0,
              total: 0,
              artifactRequired: false,
              checks: 0,
              verificationScope: '主持人复核'
            }
          }}
        />
      </AntdApp>
    );

    fireEvent.click(
      within(openMatterMenu('质量异常')).getByRole('menuitem', { name: /关联当前目标/ })
    );

    await waitFor(() =>
      expect(mocks.bindGoal).toHaveBeenCalledWith({
        matterId: 'matter-1',
        goalId: 'goal-1',
        goalRunId: 'runtime-run-1',
        goalCheckpointVersion: 4,
        role: 'primary'
      })
    );
  });

  it('selects a Matter as current background by default', async () => {
    mocks.context.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        mode: 'matter_selected',
        matters: [
          {
            matter: {
              matterId: 'matter-1',
              kind: 'general',
              title: '质量异常',
              description: '四小时内完成临时遏制',
              factRevision: 2,
              accountableOwner: { type: 'human', id: 'user-1' },
              businessObjectRefs: ['batch:QX-240901'],
              policyRefs: [],
              closurePolicyRef: 'closure:manual-review',
              state: 'active',
              rowVersion: 4,
              createdAt: '2026-09-01T10:00:00Z',
              updatedAt: '2026-09-01T15:00:00Z'
            },
            binding: {
              bindingId: 'matter-link-1',
              collaborationId: 'collaboration-1',
              matterId: 'matter-1',
              createdBy: { type: 'human', id: 'user-1' },
              createdAt: '2026-09-01T10:00:00Z'
            },
            purposeReadiness: 'ready'
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    mocks.goalBindings.mockReturnValue({
      data: {
        data: [
          {
            bindingId: 'goal-binding-1',
            matterId: 'matter-1',
            goalId: 'goal-1',
            currentRevisionId: 'goal-binding-revision-2',
            createdAt: '2026-09-01T12:00:00Z',
            revision: {
              bindingRevisionId: 'goal-binding-revision-2',
              revision: 2,
              goalRevision: {
                id: 'goal-1:revision:3',
                goalId: 'goal-1',
                revision: 3,
                digest: `sha256:${'a'.repeat(64)}`
              },
              role: 'primary',
              contributionOwner: { type: 'human', id: 'user-1' },
              contributionCriteria: [],
              state: 'active',
              supersedesRevisionId: 'goal-binding-revision-1',
              effectiveFrom: '2026-09-01T14:00:00Z',
              digest: `sha256:${'b'.repeat(64)}`,
              createdBy: { type: 'human', id: 'user-1' },
              createdAt: '2026-09-01T14:00:00Z'
            },
            source: {
              runId: 'run-1',
              checkpointVersion: 5,
              sourceRunVersion: 8,
              state: 'active'
            }
          }
        ]
      },
      isLoading: false,
      error: null
    });
    const onRunContextChange = vi.fn();
    render(
      <AntdApp>
        <CollaborationMatterWorkspace
          collaborationId="collaboration-1"
          currentUserId="user-1"
          onRunContextChange={onRunContextChange}
        />
      </AntdApp>
    );

    fireEvent.click(
      within(openMatterMenu('质量异常')).getByRole('menuitem', { name: '用于下一轮执行' })
    );
    fireEvent.click(screen.getByRole('button', { name: '用于下一轮' }));

    expect(onRunContextChange).toHaveBeenCalledWith({ matterId: 'matter-1', referenceOnly: true });
  });

  it('renders the board metadata: priority, due date, tags, avatars and counts', () => {
    mocks.context.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        matters: [
          {
            matter: {
              matterId: 'matter-1',
              kind: 'general',
              title: '质量异常',
              description: '四小时内完成临时遏制',
              factRevision: 1,
              accountableOwner: { type: 'human', id: 'user-1' },
              ownerDisplayName: '王工',
              businessObjectRefs: [],
              state: 'active',
              rowVersion: 1,
              workspace: {
                priority: 'urgent',
                external: true,
                tags: ['产品'],
                dueAt: '2020-01-01T10:00:00Z',
                stages: [],
                stageKey: ''
              },
              aggregates: {
                discussionCount: 2,
                openTodoCount: 1,
                pendingDecisionCount: 1,
                memberCount: 2,
                members: [
                  { id: 'user-1', displayName: '王工', role: 'owner' },
                  { id: 'user-2', displayName: '李工', role: 'contributor' }
                ]
              }
            },
            binding: { bindingId: 'link-1' },
            purposeReadiness: 'ready'
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    renderWorkspace();

    expect(screen.getByText('紧急')).toBeTruthy();
    expect(screen.getByText('对外')).toBeTruthy();
    expect(screen.getByText('产品')).toBeTruthy();
    expect(screen.getByText('1月1日')).toBeTruthy();
    expect(screen.getByText('王')).toBeTruthy();
    expect(screen.getByText('李')).toBeTruthy();
    expect(screen.getAllByText('需要我处理').length).toBeGreaterThan(0);
  });

  it('filters the board to my working set and restores every matter', () => {
    const matter = (matterId: string, owner: string, title: string) => ({
      matter: {
        matterId,
        kind: 'general',
        title,
        description: '',
        factRevision: 1,
        accountableOwner: { type: 'human', id: owner },
        businessObjectRefs: [],
        state: 'active',
        rowVersion: 1
      },
      binding: { bindingId: `link-${matterId}` },
      purposeReadiness: 'ready'
    });
    mocks.context.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        matters: [
          matter('matter-1', 'user-1', '我的事项'),
          matter('matter-2', 'user-2', '他人的事项')
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });

    renderWorkspace();

    expect(screen.getByRole('button', { name: '我的事项' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '他人的事项' })).toBeTruthy();

    fireEvent.click(screen.getByRole('option', { name: /我的工作集/ }));
    expect(screen.getByRole('button', { name: '我的事项' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '他人的事项' })).toBeNull();

    fireEvent.click(screen.getByRole('option', { name: /全部事项/ }));
    expect(screen.getByRole('button', { name: '他人的事项' })).toBeTruthy();
  });
});
