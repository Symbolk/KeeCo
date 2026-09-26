import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App as AntdApp } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  ApiError,
  collaborationResourcesApi,
  collaborationRunsApi,
  collaborationsApi,
  mattersApi,
  type CollaboratorView,
  type StartCollaborationRunRequest,
  type CollaborationRunView
} from '@tlaic/shared/api';
import AgentPage from './AgentPage';
import { MeetingTranscriptionController } from './meetingTranscription';
import { collaborationScenarios } from './collaborationScenarios';
import { collaborationAvatarTone } from './collaborationAvatarTone';
import { savedResource } from './collaborationResourceTestFixture';

const mocks = vi.hoisted(() => ({
  resolveEntry: vi.fn(),
  entryContextOptions: vi.fn(),
  grants: vi.fn(),
  models: vi.fn(),
  runtimeModeRefetch: vi.fn(),
  startRun: vi.fn(),
  appendInput: vi.fn(),
  createOptions: vi.fn(),
  collaborations: vi.fn(),
  collaborators: vi.fn(),
  collaborationMemory: vi.fn(),
  matterContext: vi.fn(),
  matterGoalBindings: vi.fn(),
  updateCollaborationMemory: vi.fn(),
  conversation: vi.fn(),
  conversationRequest: vi.fn(),
  conversationStream: vi.fn(),
  collaboration: vi.fn(),
  collaborationUsage: vi.fn(),
  cancelConversation: vi.fn(),
  pauseConversation: vi.fn(),
  continueConversation: vi.fn(),
  resumeConversation: vi.fn(),
  retryConversation: vi.fn(),
  decideApproval: vi.fn(),
  provideInput: vi.fn(),
  compactContext: vi.fn(),
  navigate: vi.fn(),
  aaasAgents: vi.fn(),
  users: vi.fn(),
  runtimeObservation: vi.fn(),
  collaborationChannelStatus: vi.fn(),
  uploadAttachment: vi.fn(),
  attachment: vi.fn(),
  clipboardWrite: vi.fn(),
  confirmAutomation: vi.fn(),
  createAutomationTask: vi.fn(),
  createConversionJob: vi.fn(),
  officePreview: vi.fn()
}));

vi.mock('@tlaic/shared/api', async (original) => ({
  ...(await original<typeof import('@tlaic/shared/api')>()),
  resolveSuperEntry: (...args: unknown[]) => mocks.resolveEntry(...args),
  getEntryContextOptions: (...args: unknown[]) => mocks.entryContextOptions(...args),
  createConfirmedAutomation: (...args: unknown[]) => mocks.confirmAutomation(...args)
}));

vi.mock('@tlaic/shared/agent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/agent')>();
  return {
    ...actual,
    useOfficePreview: () => {
      const workspace = actual.useOfficePreview();
      return mocks.officePreview() ?? workspace;
    }
  };
});

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

const authMock = vi.hoisted(() => ({
  status: 'authenticated'
}));

vi.mock('@tlaic/shared/auth', () => ({
  useCurrentUser: () =>
    authMock.status === 'authenticated'
      ? { tenantId: 'tenant-one', id: 'user-zhou', name: '周鹏' }
      : null,
  useAuth: () => ({
    user:
      authMock.status === 'authenticated'
        ? { tenantId: 'tenant-one', id: 'user-zhou', name: '周鹏' }
        : null,
    status: authMock.status
  }),
  useAuthChallenge: () => ({ requestLogin: vi.fn(), closeLogin: vi.fn(), loginOpen: false })
}));

vi.mock('@tlaic/shared/hooks', () => ({
  useKnowledgeBases: () => ({ data: [], isLoading: false, error: null, refetch: vi.fn() }),
  useRuntimeModes: () => ({
    data: {
      revision: 'catalog-1',
      defaultId: 'mode-adaptive',
      items: [
        ['adaptive', 'ReAct'],
        ['focused', '顺序执行'],
        ['parallel', '依赖并行'],
        ['planned', '计划执行'],
        ['review', '生成评审']
      ].map(([key, name]) => ({
        id: `mode-${key}`,
        revision: 'revision-1',
        name,
        summary: '插件提供的模式',
        mechanism: { name: 'Test mechanism', idea: '插件控制任务推进' },
        packageKey: `orchestrator.${key}`,
        packageName: '测试模式',
        providerVersion: '1',
        group: 'common',
        available: true,
        reason: '',
        reasonCode: '',
        legacyKey: key
      }))
    },
    isLoading: false,
    error: null,
    refetch: mocks.runtimeModeRefetch
  }),
  queryKeys: { automation: { tasks: () => ['automation-tasks'] } },
  useSelfAgentGrants: () => mocks.grants(),
  useSelfExecutionModels: () => mocks.models(),
  useSelfModels: () => mocks.models(),
  useSendCollaborationMessage: (...args: unknown[]) => {
    mocks.createOptions(...args);
    return mocks.startRun();
  },
  useAppendCollaborationInput: () => mocks.appendInput(),
  useCollaborationRuns: (...args: unknown[]) => mocks.collaborations(...args),
  useCollaborationCollaborators: (...args: unknown[]) => mocks.collaborators(...args),
  useCollaborationMemory: (...args: unknown[]) => mocks.collaborationMemory(...args),
  useCollaborationMatterContext: (...args: unknown[]) => mocks.matterContext(...args),
  useCollaborationMessageAssignments: () => ({
    data: { data: [] },
    isLoading: false,
    error: null
  }),
  useAssignMatterMessages: () => ({
    mutateAsync: vi.fn().mockResolvedValue({ data: [] }),
    isPending: false,
    error: null
  }),
  useMatterGoalBindings: () => mocks.matterGoalBindings(),
  useMatters: () => ({ data: { data: [] }, error: null, isLoading: false }),
  useCreateMatter: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCaptureMatter: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateMatterMemory: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useBindCollaborationMatter: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUnbindCollaborationMatter: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useBindMatterGoal: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateCollaborationMemory: () => mocks.updateCollaborationMemory(),
  useCollaborationRun: (
    collaborationId: unknown,
    runId: unknown,
    options: unknown,
    stream: unknown
  ) => {
    mocks.conversationRequest(collaborationId, runId, options);
    mocks.conversationStream(stream);
    return mocks.conversation(runId, options);
  },
  useCollaborationState: (...args: unknown[]) => mocks.collaboration(...args),
  useCollaborationUsage: () => mocks.collaborationUsage(),
  useCancelCollaborationRun: () => mocks.cancelConversation(),
  usePauseCollaborationRun: () => mocks.pauseConversation(),
  useContinueCollaborationRun: () => mocks.continueConversation(),
  useResumeCollaborationRun: () => mocks.resumeConversation(),
  useRetryCollaborationRun: () => mocks.retryConversation(),
  useDecideCollaborationRunApproval: () => mocks.decideApproval(),
  useProvideCollaborationRunInput: () => mocks.provideInput(),
  useCompactCollaborationContext: () => mocks.compactContext(),
  useAaasAgents: () => mocks.aaasAgents(),
  useUsers: () => mocks.users(),
  useRuntimeExecutionObservation: (...args: unknown[]) => mocks.runtimeObservation(...args),
  useCollaborationRuntimeStatus: (...args: unknown[]) => mocks.collaborationChannelStatus(...args),
  useUploadAgentAttachment: () => mocks.uploadAttachment(),
  useAgentAttachment: (...args: unknown[]) => mocks.attachment(...args),
  useCreateAutomationTask: () => mocks.createAutomationTask(),
  useCreateConversionJob: () => mocks.createConversionJob(),
  useCollaborationPluginCatalog: () => ({
    data: { items: [] },
    isLoading: false,
    error: null
  }),
  useCollaborationPlugins: () => ({
    data: undefined,
    isLoading: false,
    error: null
  }),
  useReviseCollaborationPlugins: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
    error: null
  })
}));

vi.mock('./MatterDetails', () => ({
  MatterDetails: ({
    matterId,
    onBack,
    onContinue
  }: {
    matterId: string;
    onBack: () => void;
    onContinue?: (entry: unknown, context: unknown) => void;
  }) => (
    <section aria-label="事项详情">
      <output aria-label="当前事项">{matterId}</output>
      <button type="button" onClick={onBack}>
        返回事项列表
      </button>
      <button
        type="button"
        onClick={() =>
          onContinue?.(
            { collaborationId: 'collab-nav-1', created: false },
            { matterId, referenceOnly: true }
          )
        }
      >
        继续协作
      </button>
    </section>
  )
}));

const primaryGrant = {
  grant: {
    grantId: 'grant-primary',
    agentId: 'agent-primary',
    displayName: '企业任务助手'
  },
  release: {
    key: 'primary-assistant',
    name: '企业任务助手',
    description: '企业任务智能体',
    plugins: ['任务处理', '产物生成']
  }
};

const fallbackGrant = {
  grant: {
    grantId: 'grant-weekly-report',
    displayName: '项目周报智能体'
  },
  release: {
    key: 'weekly-report',
    name: '项目周报智能体',
    description: '整理项目进展并生成周报'
  }
};

const activePresentation = {
  lifecycle: 'active' as const,
  stage: 2,
  label: '执行中',
  detail: '智能体正在执行任务',
  activity: '企业任务助手正在执行步骤…',
  tone: 'running',
  allowedActions: ['cancel'] as const
};

const succeededPresentation = {
  lifecycle: 'terminal' as const,
  stage: 3,
  label: '已完成',
  detail: '本轮执行已完成',
  activity: '本轮执行已完成',
  tone: 'success',
  allowedActions: []
};

const queuedPresentation = {
  lifecycle: 'active' as const,
  stage: 1,
  label: '执行已规划',
  detail: '执行计划已建立，等待开始执行',
  activity: '执行计划已建立，等待智能体开始…',
  tone: 'running',
  allowedActions: ['cancel'] as const
};

const waitingApprovalPresentation = {
  lifecycle: 'waiting' as const,
  stage: 1,
  label: '等待审批',
  detail: '批准后继续执行',
  activity: '执行计划正在等待审批',
  tone: 'waiting',
  allowedActions: ['cancel'] as const
};

const cancellingPresentation = {
  lifecycle: 'active' as const,
  stage: 2,
  label: '执行停止中',
  detail: '正在安全结束当前执行',
  activity: '正在停止当前执行…',
  tone: 'cancelling',
  allowedActions: []
};

const failedPresentation = {
  lifecycle: 'terminal' as const,
  stage: 3,
  label: '本轮执行失败',
  detail: '执行未完成，可以重试',
  activity: '本轮执行失败',
  tone: 'failed',
  allowedActions: ['retry'] as const
};

const collaborationRunView: CollaborationRunView = {
  runId: 'run-1',
  goal: {
    id: 'goal-1',
    title: '形成管理周报',
    outcome: '整理本周项目进展并形成可直接发送的管理周报',
    successCriteria: ['覆盖本周进展、风险和下周计划']
  },
  status: 'running',
  presentation: { ...activePresentation, allowedActions: [...activePresentation.allowedActions] },
  strategy: 'supervisor',
  usage: {
    tokens: 0,
    costMicros: 0,
    maxTokens: 20_000,
    maxCostMicros: 0,
    handoffs: 0,
    replans: 0
  },
  steps: [
    {
      id: 'step-01',
      role: 'delegate',
      status: 'running',
      agentName: '企业任务助手',
      attempt: 1,
      dependsOn: []
    }
  ],
  collaborationId: '3d2f1c4a-8b90-4e11-a222-b333c444d555',
  createdAt: '2026-08-14T01:02:03Z',
  updatedAt: '2026-08-14T01:02:04Z'
};

const waitingHumanHelpRun: CollaborationRunView = {
  ...collaborationRunView,
  status: 'waiting_input',
  presentation: {
    lifecycle: 'waiting',
    stage: 2,
    label: '等待补充信息',
    detail: '补充后将从当前位置继续执行',
    activity: 'KeeCo 正在等待你的回复',
    tone: 'waiting',
    allowedActions: ['cancel']
  },
  inputRequests: [
    {
      type: 'input_request',
      status: 'pending',
      interactionId: 'host-input-safe-1',
      stepId: 'host',
      agentName: 'KeeCo',
      prompt: `\`\`\`ask-human-help
{"version":"1","id":"report-range","title":"汇报范围","description":"请选择完成汇报所必需的范围","fields":[{"id":"range","type":"single_select","label":"汇报范围","required":true,"options":[{"label":"本周","value":"week"}]}]}
\`\`\``,
      options: [],
      expectedVersion: 2,
      deadline: '2026-08-21T12:00:00Z'
    }
  ]
};

function collaborationMember(
  type: CollaboratorView['principal']['type'],
  id: string,
  name: string,
  overrides: Partial<CollaboratorView> = {}
): CollaboratorView {
  return {
    collaborationId: collaborationRunView.collaborationId,
    principal: { type, id },
    displayName: name,
    role: 'contributor',
    scope: 'collaboration',
    scopeId: '',
    status: 'active',
    addedBy: { type: 'human', id: 'user-zhou' },
    reason: '',
    joinedAt: collaborationRunView.createdAt,
    ...overrides
  };
}

describe('AgentPage', () => {
  beforeEach(() => {
    sessionStorage.removeItem('entry-draft:v1:tenant-one:user-zhou');
    mocks.officePreview.mockReturnValue(undefined);
    mocks.matterContext.mockReturnValue({ data: undefined, error: null, isLoading: false });
    mocks.matterGoalBindings.mockReturnValue({
      data: { data: [] },
      error: null,
      isLoading: false
    });
    window.localStorage.removeItem('tlaic.collaborationRailMeta');
    authMock.status = 'authenticated';
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mocks.clipboardWrite.mockResolvedValue(undefined) }
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn()
    });
    mocks.grants.mockReturnValue({ data: [primaryGrant], isLoading: false });
    mocks.models.mockReturnValue({
      data: [
        {
          modelCatalogId: 'model-catalog',
          modelId: 'gpt-5.6',
          displayName: 'GPT 企业版',
          providerId: 'openai',
          providerName: 'OpenAI'
        }
      ],
      isLoading: false
    });
    mocks.resolveEntry.mockResolvedValue({ context: [], scene: 'general', reason: '开始新协作' });
    mocks.entryContextOptions.mockResolvedValue({ items: [], truncated: false });
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ ...collaborationRunView, status: 'queued' }),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.appendInput.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        accepted: true,
        created: true,
        collaborationId: collaborationRunView.collaborationId,
        inputId: 'input-1',
        messageId: 'message-1',
        requestedMode: 'steer',
        delivery: 'next_step',
        status: 'pending',
        sourceRunId: collaborationRunView.runId,
        targetRunId: collaborationRunView.runId
      }),
      isPending: false,
      error: null
    });
    mocks.collaborations.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn()
    });
    vi.spyOn(collaborationsApi, 'joinCollaborator').mockRejectedValue(new Error('not invited'));
    mocks.collaborators.mockReturnValue({
      data: {
        data: [
          collaborationMember('human', 'user-zhou', '周鹏', { role: 'owner' }),
          collaborationMember('agent', 'agent-primary', '企业任务助手')
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined)
    });

    mocks.collaborationMemory.mockReturnValue({
      data: {
        collaborationId: collaborationRunView.collaborationId,
        documents: [],
        contributions: [
          { layer: 'tenant', label: '全局', characters: 0, percent: 0 },
          { layer: 'team', label: '团队', characters: 0, percent: 0 },
          { layer: 'user', label: '协作用户', characters: 0, percent: 0 },
          { layer: 'agent', label: '智能体', characters: 0, percent: 0 },
          { layer: 'collaboration', label: '协作记忆', characters: 0, percent: 0 }
        ],
        privateMemoryAvailableToAgents: false
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined)
    });
    mocks.updateCollaborationMemory.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(undefined),
      isPending: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: collaborationRunView, error: null });
    mocks.collaboration.mockReturnValue({ data: undefined, error: null });
    mocks.collaborationUsage.mockReturnValue({ data: undefined, error: null });
    mocks.cancelConversation.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ ...collaborationRunView, status: 'running' }),
      isPending: false,
      error: null
    });
    mocks.pauseConversation.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ ...collaborationRunView, status: 'pausing' }),
      isPending: false,
      error: null
    });
    mocks.continueConversation.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ ...collaborationRunView, status: 'running' }),
      isPending: false,
      error: null
    });
    mocks.resumeConversation.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ ...collaborationRunView, status: 'running' }),
      isPending: false,
      error: null
    });
    mocks.retryConversation.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ ...collaborationRunView, status: 'queued' }),
      isPending: false,
      error: null
    });
    mocks.decideApproval.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ status: 'approved' }),
      isPending: false,
      error: null
    });
    mocks.provideInput.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(collaborationRunView),
      isPending: false,
      error: null
    });
    mocks.compactContext.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        accepted: true,
        created: true,
        collaborationId: collaborationRunView.collaborationId,
        memoryStatus: 'updated'
      }),
      isPending: false,
      error: null
    });
    mocks.aaasAgents.mockReturnValue({ data: [], isLoading: false, error: null });
    mocks.users.mockReturnValue({ data: [], isLoading: false, error: null });
    mocks.runtimeObservation.mockReturnValue({ data: undefined, isError: false });
    mocks.collaborationChannelStatus.mockReturnValue('connected');
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      error: null
    });
    mocks.attachment.mockReturnValue({ data: undefined, isLoading: false, error: null });
    mocks.confirmAutomation.mockReset().mockResolvedValue({
      id: 'created-task',
      name: '周报',
      enabled: false,
      schedule: { timezone: 'Asia/Shanghai' }
    });
    mocks.createAutomationTask.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(undefined),
      isPending: false
    });
    mocks.createConversionJob.mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
  });

  it('opens the native Cordis directory for direct collaboration', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: '按需调用能力，调整能力选择' }));

    expect(await screen.findByRole('tab', { name: '官方内置' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '推荐' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '社区发现' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '已安装' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: '按需调用可用能力' })).toBeNull();
  });

  it('carries selected knowledge through admission without rewriting the message', async () => {
    const createMutate = mocks.startRun().mutateAsync;
    renderPage('/agent?knowledge=kb-one&knowledge=kb-two');
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '产品保修多久？' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() =>
      expect(createMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          message: '产品保修多久？',
          grants: [{ contract: 'harness.knowledge.v1', knowledgeBaseIds: ['kb-one', 'kb-two'] }]
        })
      )
    );
  });

  it('opens knowledge selection from plus and omits scope after clearing its last reference', async () => {
    const createMutate = mocks.startRun().mutateAsync;
    renderPage('/agent?knowledge=kb-one');
    expect(screen.queryByRole('combobox', { name: '本次对话使用的知识库' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '知识库' }));
    expect(await screen.findByRole('dialog', { name: '选择知识库' })).toBeTruthy();
    expect(screen.getByText(/未选择时，AI 会根据任务决定/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '完 成' }));
    fireEvent.click(screen.getByLabelText('移除知识库 kb-one'));
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '你好' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(createMutate).toHaveBeenCalled());
    expect(createMutate.mock.calls.at(-1)?.[0].message).toBe('你好');
    expect(createMutate.mock.calls.at(-1)?.[0].grants).toBeUndefined();
  });

  it('uploads attachments, previews parsed content, and submits only attachment ids', async () => {
    const uploaded = {
      id: 'attachment-1',
      name: 'brief.html',
      mediaType: 'text/html',
      sizeBytes: 29,
      contentDigest: `sha256:${'a'.repeat(64)}`,
      extractedCharacters: 29,
      truncated: false,
      status: 'ready' as const,
      preview: '# Brief\n\nRevenue grew 20%.',
      createdAt: '2026-08-19T03:00:00Z'
    };
    const uploadMutate = vi.fn().mockResolvedValue(uploaded);
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: uploadMutate,
      isPending: false,
      error: null
    });
    mocks.attachment.mockImplementation((attachmentId: unknown) => ({
      data:
        attachmentId === uploaded.id
          ? { ...uploaded, content: '# Brief\n\nRevenue grew 20%.' }
          : undefined,
      isLoading: false,
      error: null
    }));
    const createMutate = mocks.startRun().mutateAsync;
    renderPage();

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).toBeTruthy();
    const file = new File(['# Brief\n\nRevenue grew 20%.'], 'brief.html', {
      type: 'text/html'
    });
    fireEvent.change(fileInput!, { target: { files: [file] } });

    await waitFor(() => expect(uploadMutate).toHaveBeenCalledWith(file));
    const previewButton = await screen.findByRole('button', { name: '放大附件 brief.html' });
    fireEvent.click(previewButton);
    const previewDialog = await screen.findByRole('dialog');
    expect(within(previewDialog).getByText(/Revenue grew 20%/)).toBeTruthy();
    fireEvent.click(within(previewDialog).getByRole('button', { name: 'Close' }));

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请基于附件总结' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      message: '请基于附件总结',
      attachmentIds: ['attachment-1']
    });
    expect(createMutate.mock.calls[0][0].message).not.toContain('Revenue grew 20%');
  });

  it('does not preview a partial attachment placeholder as document text', async () => {
    const placeholder = '[file attachment: blank.html]';
    const uploaded = {
      id: 'attachment-partial',
      name: 'blank.html',
      mediaType: 'text/html',
      sizeBytes: 29,
      contentDigest: `sha256:${'a'.repeat(64)}`,
      extractedCharacters: 0,
      truncated: false,
      status: 'partial' as const,
      parseDiagnostic: 'text_unavailable',
      preview: placeholder,
      createdAt: '2026-08-19T03:00:00Z'
    };
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(uploaded),
      isPending: false,
      error: null
    });
    mocks.attachment.mockImplementation((attachmentId: unknown) => ({
      data: attachmentId === uploaded.id ? { ...uploaded, content: placeholder } : undefined,
      isLoading: false,
      error: null
    }));
    renderPage();
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    fireEvent.change(fileInput!, {
      target: { files: [new File(['# Blank'], 'blank.html', { type: 'text/html' })] }
    });
    fireEvent.click(await screen.findByRole('button', { name: '放大附件 blank.html' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('原件已保留，暂无可用正文预览。')).toBeTruthy();
    expect(within(dialog).queryByText(placeholder)).toBeNull();
  });

  it('announces attachment upload failures instead of failing silently', async () => {
    const uploadError = Object.assign(new Error('Attachment is unprocessable'), {
      status: 422,
      code: 'unknown',
      body: { code: 'attachment_format_unsupported' }
    });
    const uploadMutate = vi.fn().mockRejectedValue(uploadError);
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: uploadMutate,
      isPending: false,
      error: uploadError
    });
    renderPage();

    const file = new File(['OLE'], '论文升级版.doc', { type: 'application/msword' });
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [file] }
    });

    expect(await screen.findByText('论文升级版.doc：暂不支持这种文件格式')).toBeTruthy();
    expect(screen.getByLabelText('论文升级版.doc：暂不支持这种文件格式')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect((screen.getByRole('button', { name: '发送消息' }) as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('opens an uploaded Office template in the collaboration side editor after it enters the message', async () => {
    const template = {
      id: 'attachment-template',
      name: '项目模板.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 2048,
      contentDigest: `sha256:${'d'.repeat(64)}`,
      extractedCharacters: 18,
      truncated: false,
      status: 'ready' as const,
      preview: '项目模板',
      createdAt: '2026-08-29T01:00:00Z'
    };
    const openOfficePreview = vi.fn();
    mocks.officePreview.mockReturnValue({
      openOfficePreview,
      officePreviewOpen: false,
      officeSelection: undefined,
      officeAgentRequest: undefined,
      clearOfficeAgentRequest: vi.fn()
    });
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(template),
      isPending: false,
      error: null
    });
    const startMutate = vi
      .fn()
      .mockResolvedValue({ ...collaborationRunView, attachments: [template] });
    mocks.startRun.mockReturnValue({
      mutateAsync: startMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();

    const file = new File(['docx'], template.name, { type: template.mediaType });
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [file] }
    });
    await screen.findByRole('button', { name: `放大附件 ${template.name}` });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(startMutate).toHaveBeenCalledTimes(1));
    await act(async () => {
      await startMutate.mock.results[0]!.value;
    });
    const messageAttachments = await screen.findByLabelText('消息附件');
    fireEvent.click(
      within(messageAttachments).getByRole('button', { name: `预览附件 ${template.name}` })
    );

    expect(openOfficePreview).toHaveBeenCalledWith({
      attachmentId: template.id,
      name: template.name
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pastes mixed files, uploads them together, and shows them on the user message', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    const markdown = {
      id: 'attachment-md',
      name: 'brief.md',
      mediaType: 'text/markdown',
      sizeBytes: 12,
      contentDigest: `sha256:${'b'.repeat(64)}`,
      extractedCharacters: 12,
      truncated: false,
      status: 'ready' as const,
      preview: '# Brief',
      createdAt: '2026-08-26T03:00:00Z'
    };
    const image = {
      id: 'attachment-png',
      name: 'shot.png',
      mediaType: 'image/png',
      sizeBytes: 8,
      contentDigest: `sha256:${'c'.repeat(64)}`,
      extractedCharacters: 28,
      truncated: false,
      status: 'ready' as const,
      preview: '[image attachment: shot.png]',
      createdAt: '2026-08-26T03:00:00Z'
    };
    const uploadMutate = vi.fn().mockResolvedValueOnce(markdown).mockResolvedValueOnce(image);
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: uploadMutate,
      isPending: false,
      error: null
    });
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({
        ...collaborationRunView,
        attachments: [markdown, image]
      }),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    const createMutate = mocks.startRun().mutateAsync;
    renderPage();

    const notes = new File(['# Brief'], 'brief.md', { type: 'text/markdown' });
    const screenshot = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'shot.png', {
      type: 'image/png'
    });
    const composer = document.querySelector('.agent-input-composer');
    expect(composer).toBeTruthy();
    fireEvent.paste(composer!, {
      clipboardData: {
        files: [notes, screenshot],
        items: [
          { kind: 'file', type: notes.type, getAsFile: () => notes },
          { kind: 'file', type: screenshot.type, getAsFile: () => screenshot }
        ],
        types: ['Files']
      }
    });

    await waitFor(() => expect(uploadMutate).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: '放大附件 brief.md' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '放大附件 shot.png' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      message: '请查看附件',
      attachmentIds: ['attachment-md', 'attachment-png']
    });
    const messageAttachments = await screen.findByLabelText('消息附件');
    expect(
      within(messageAttachments).getByRole('button', { name: '预览附件 brief.md' })
    ).toBeTruthy();
    expect(
      within(messageAttachments).getByRole('button', { name: '预览附件 shot.png' })
    ).toBeTruthy();
  });

  it('keeps extra user-message attachments collapsed until expanded', async () => {
    const attachments = Array.from({ length: 8 }, (_, index) => ({
      id: `attachment-many-${index}`,
      name: `file-${index}.md`,
      mediaType: 'text/markdown',
      sizeBytes: 12,
      contentDigest: `sha256:${'d'.repeat(64)}`,
      extractedCharacters: 12,
      truncated: false,
      status: 'ready' as const,
      preview: '# File',
      createdAt: '2026-08-26T03:00:00Z'
    }));
    const completed = {
      ...collaborationRunView,
      runId: 'run-many-attachments',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      message: '请看这些材料',
      attachments,
      result: { answer: '已经看过这些材料。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-many-attachments'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '请看这些材料',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /请看这些材料/ }));
    const userMessage = await screen.findByLabelText('用户消息');
    const reply = userMessage.querySelector('.agent-home-user-reply.has-attachments');
    expect(reply).toBeTruthy();
    const messageAttachments = within(reply as HTMLElement).getByLabelText('消息附件');
    expect(userMessage.querySelector('.agent-home-user-reply')?.textContent).toContain(
      '请看这些材料'
    );
    expect(
      (userMessage.querySelector('.agent-message-content') as Node).compareDocumentPosition(
        messageAttachments
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(within(messageAttachments).getAllByRole('button', { name: /预览附件/ })).toHaveLength(4);
    expect(within(messageAttachments).getAllByText('M')).toHaveLength(4);
    expect(
      within(messageAttachments).queryByRole('button', { name: '预览附件 file-7.md' })
    ).toBeNull();

    fireEvent.click(within(messageAttachments).getByRole('button', { name: '还有 4 个附件' }));
    expect(within(messageAttachments).getAllByRole('button', { name: /预览附件/ })).toHaveLength(8);
    fireEvent.click(within(messageAttachments).getByRole('button', { name: '收起附件' }));
    expect(within(messageAttachments).getAllByRole('button', { name: /预览附件/ })).toHaveLength(4);
  });

  it('shows the live WebSocket state at the top-right of the composer', () => {
    renderPage();

    expect(mocks.collaborationChannelStatus).toHaveBeenCalledWith(true);
    const status = screen.getByRole('status', { name: '实时连接：已连接' });
    expect(status.className).toContain('is-connected');
    expect(status.closest('.agent-home-composer')).toBeTruthy();
  });

  it('restores the owner task history and opens a durable task on selection', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-history-1',
            title: '整理上周项目风险并形成跟进清单',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collaboration-history-1',
            createdAt: '2026-08-13T01:02:03Z',
            updatedAt: '2026-08-13T01:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null
    });
    renderPage();

    const history = await screen.findByRole('button', { name: /整理上周项目风险并形成跟进清单/ });
    fireEvent.click(history);

    await waitFor(() =>
      expect(mocks.conversation).toHaveBeenLastCalledWith(
        'run-history-1',
        expect.objectContaining({ enabled: true })
      )
    );
    expect(screen.getAllByText('整理上周项目风险并形成跟进清单')).toHaveLength(3);
    expect(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByText(
        '整理上周项目风险并形成跟进清单'
      )
    ).toBeTruthy();
    expect(mocks.navigate).toHaveBeenCalledWith('/?cid=collaboration-history-1');
  });

  it('shows the full collaboration title in the workspace header instead of an 18-character clip', async () => {
    const fullTitle = '帮我查一下今天的Agent Memory相关的最新论文';
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-long-title',
            title: fullTitle,
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collaboration-long-title',
            createdAt: '2026-08-13T01:02:03Z',
            updatedAt: '2026-08-13T01:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: new RegExp(fullTitle) }));

    expect(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByText(fullTitle)
    ).toBeTruthy();
    expect(screen.queryByText('帮我查一下今天的Agent Memo…')).toBeNull();
  });

  it('renders one sidebar entry per conversation and opens its latest turn', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-latest',
            title: '当前这一轮',
            goal: collaborationRunView.goal,
            status: 'running',
            collaborationId: 'collaboration-shared',
            createdAt: '2026-08-13T02:02:03Z',
            updatedAt: '2026-08-13T02:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null
    });

    renderPage();

    const history = screen.getByRole('region', { name: '最近协作列表' });
    const heading = screen
      .getByRole('heading', { name: '最近协作' })
      .closest('.agent-home-history-heading') as HTMLElement;
    expect(
      within(heading)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'))
    ).toEqual(['协作分组', '发起协作']);
    expect(within(history).getAllByRole('button', { name: '当前这一轮' })).toHaveLength(1);
    expect(within(history).getByText('运行中')).toBeTruthy();
    fireEvent.click(within(history).getByRole('button', { name: '当前这一轮' }));
    await waitFor(() =>
      expect(mocks.conversation).toHaveBeenLastCalledWith(
        'run-latest',
        expect.objectContaining({ enabled: true })
      )
    );
  });

  it('restores passive waits in unopened sidebar rows and clears them when the server resumes', async () => {
    const summary = {
      latestRunId: 'run-background-wait',
      title: '等待更新的文档',
      goal: collaborationRunView.goal,
      status: 'running',
      waitingForEvent: true,
      collaborationId: 'collaboration-background-wait',
      createdAt: collaborationRunView.createdAt,
      updatedAt: collaborationRunView.updatedAt
    };
    mocks.collaborations.mockReturnValue({ data: { data: [summary] }, isLoading: false });
    mocks.conversation.mockReturnValue({ data: undefined, error: null });
    const page = renderPage();
    const row = await screen.findByRole('button', { name: summary.title });
    expect(within(row).getByText('等待条件')).toBeTruthy();
    expect(row.getAttribute('aria-description')).toBe('等待条件');
    expect(within(row).queryByText('运行中')).toBeNull();
    // The wait flag itself invalidates the list even if the title/order time
    // has not changed. Changing grouping triggers the mocked query re-render.
    mocks.collaborations.mockReturnValue({
      data: { data: [{ ...summary, waitingForEvent: false }] },
      isLoading: false
    });
    fireEvent.click(screen.getByRole('button', { name: '协作分组' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '按参与分组' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('button', { name: summary.title })).getByText('运行中')
      ).toBeTruthy()
    );
    expect(
      within(screen.getByRole('button', { name: summary.title })).queryByText('等待条件')
    ).toBeNull();
    page.unmount();
    mocks.collaborations.mockReturnValue({
      data: { data: [{ ...summary, status: 'cancelled' }] },
      isLoading: false
    });
    renderPage();
    const cancelled = await screen.findByRole('button', { name: summary.title });
    expect(within(cancelled).queryByText('等待条件')).toBeNull();
    expect(within(cancelled).queryByText('运行中')).toBeNull();
  });

  it('retains a live passive wait after leaving the conversation and distinguishes human input', async () => {
    const waiting = {
      ...collaborationRunView,
      runId: 'run-live-wait',
      collaborationId: 'collaboration-live-wait',
      status: 'running' as const,
      steps: [],
      result: undefined,
      presentation: { ...activePresentation, lifecycle: 'waiting' as const, label: '等待文档更新' }
    };
    const other = {
      ...collaborationRunView,
      runId: 'run-other',
      collaborationId: 'collaboration-other',
      status: 'waiting_input' as const,
      presentation: { ...activePresentation, lifecycle: 'waiting' as const, label: '等待补充信息' }
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          { ...waiting, latestRunId: waiting.runId, title: '后台文档任务', waitingForEvent: false },
          { ...other, latestRunId: other.runId, title: '需要用户回复' }
        ]
      },
      isLoading: false
    });
    mocks.conversation.mockImplementation((runId) => ({
      data: runId === waiting.runId ? waiting : runId === other.runId ? other : undefined,
      error: null
    }));
    renderPage();
    const row = await screen.findByRole('button', { name: '后台文档任务' });
    fireEvent.click(row);
    await waitFor(() => expect(row.getAttribute('aria-description')).toBe('等待条件'));
    expect(within(row).queryByText('运行中')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '需要用户回复' }));
    await waitFor(() =>
      expect(mocks.conversation).toHaveBeenLastCalledWith(other.runId, expect.anything())
    );
    expect(within(row).getByText('等待条件')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '需要用户回复' }).getAttribute('aria-description')
    ).toBe('等待回复');
  });

  it('groups the history list by initiator after switching to participation mode', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-mine',
            title: '我发起的协作',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collab-mine',
            createdAt: '2026-08-29T02:00:00Z',
            updatedAt: '2026-08-29T10:00:00Z',
            createdByUserId: 'user-zhou',
            participation: 'initiated'
          },
          {
            latestRunId: 'run-theirs',
            title: '我参与的协作',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collab-theirs',
            createdAt: '2026-08-28T02:00:00Z',
            updatedAt: '2026-08-28T10:00:00Z',
            createdByUserId: 'user-lin',
            participation: 'participated'
          }
        ]
      },
      isLoading: false,
      error: null
    });

    renderPage();

    const history = screen.getByRole('region', { name: '最近协作列表' });
    fireEvent.click(screen.getByRole('button', { name: '协作分组' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '按参与分组' }));
    const initiated = within(history)
      .getByRole('heading', { name: '我发起的' })
      .closest('section')!;
    const participated = within(history)
      .getByRole('heading', { name: '我参与的' })
      .closest('section')!;
    expect(within(initiated).getByRole('button', { name: '我发起的协作' })).toBeTruthy();
    expect(within(participated).getByRole('button', { name: '我参与的协作' })).toBeTruthy();
  });

  it('labels specialized history items and opens them on their purpose route', () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-conversion',
            title: '整理现有规范',
            purpose: 'conversion',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collab-conversion',
            createdAt: '2026-08-29T02:00:00Z',
            updatedAt: '2026-08-29T10:00:00Z'
          },
          {
            latestRunId: 'run-automation',
            title: '创建每日简报',
            purpose: 'automation',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collab-automation',
            createdAt: '2026-08-28T02:00:00Z',
            updatedAt: '2026-08-28T10:00:00Z'
          }
        ]
      },
      isLoading: false,
      error: null
    });

    renderPage();

    expect(screen.getByText('能力转化')).toBeTruthy();
    expect(screen.getByText('自动任务')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '创建每日简报，用途：自动任务' }));
    expect(mocks.navigate).toHaveBeenCalledWith('/?purpose=automation&cid=collab-automation');
  });

  it('loads additional history pages with the recency cursor', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-recent',
            title: '最近协作',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collab-recent',
            createdAt: '2026-08-29T02:00:00Z',
            updatedAt: '2026-08-29T10:00:00Z'
          }
        ],
        hasMore: true
      },
      isLoading: false,
      error: null
    });
    vi.spyOn(collaborationRunsApi, 'list').mockResolvedValue({
      data: [
        {
          latestRunId: 'run-older',
          title: '更早协作',
          goal: collaborationRunView.goal,
          status: 'succeeded',
          collaborationId: 'collab-older',
          createdAt: '2026-07-12T02:00:00Z',
          updatedAt: '2026-07-12T10:00:00Z'
        }
      ],
      hasMore: false
    } as never);

    renderPage();

    fireEvent.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByRole('button', { name: '更早协作' })).toBeTruthy();
    expect(collaborationRunsApi.list).toHaveBeenCalledWith(20, undefined, {
      afterUpdatedAt: '2026-08-29T10:00:00Z',
      afterId: 'collab-recent'
    });
  });

  it('joins an invited collaboration from ?cid= when it is not yet in history', async () => {
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.collaborations.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      error: null,
      refetch
    });
    vi.spyOn(collaborationsApi, 'joinCollaborator').mockResolvedValue({} as never);

    renderPage('/?cid=collaboration-invited');

    await waitFor(() =>
      expect(collaborationsApi.joinCollaborator).toHaveBeenCalledWith({
        collaborationId: 'collaboration-invited'
      })
    );
    expect(refetch).toHaveBeenCalled();
  });

  it('keeps a visible rename error and the draft until the service accepts a retry', async () => {
    vi.spyOn(collaborationsApi, 'get').mockResolvedValue({
      name: '原始协作标题',
      version: 7
    } as never);
    const rename = vi
      .spyOn(collaborationsApi, 'rename')
      .mockRejectedValueOnce(new ApiError(404, 'Not found', undefined))
      .mockResolvedValue({} as never);
    const refetch = vi.fn().mockResolvedValue(undefined);
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-rename',
            title: '原始协作标题',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collaboration-rename',
            createdAt: '2026-08-13T02:02:03Z',
            updatedAt: '2026-08-13T02:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch
    });

    renderPage();

    const history = screen.getByRole('region', { name: '最近协作列表' });
    fireEvent.contextMenu(within(history).getByRole('button', { name: '原始协作标题' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '会议纪要' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => expect(rename).toHaveBeenCalledTimes(1));
    expect((await screen.findByRole('alert')).textContent).toBe(
      '当前暂时无法重命名此协作。输入的名称已保留，请稍后重试。'
    );
    expect(within(history).getByRole('button', { name: '原始协作标题' })).toBeTruthy();
    expect((within(dialog).getByRole('textbox') as HTMLInputElement).value).toBe('会议纪要');
    fireEvent.click(within(dialog).getByRole('button', { name: /保\s*存/ }));

    await waitFor(() => {
      expect(within(history).getByRole('button', { name: '会议纪要' })).toBeTruthy();
    });
    expect(
      JSON.parse(window.localStorage.getItem('tlaic.collaborationRailMeta') ?? '{}').titles
    ).toEqual({});
    expect(rename).toHaveBeenLastCalledWith({
      collaborationId: 'collaboration-rename',
      name: '会议纪要',
      expectedVersion: 7,
      expectedName: '原始协作标题'
    });
    expect(refetch).toHaveBeenCalled();
  });

  it('updates generated titles without changing messages or losing the title on follow-up', async () => {
    const prompt = '请整理会议纪要并列出所有后续待办';
    const collaborationId = collaborationRunView.collaborationId;
    const summary = {
      latestRunId: collaborationRunView.runId,
      title: '新的协作',
      message: prompt,
      goal: collaborationRunView.goal,
      status: 'succeeded',
      collaborationId,
      createdAt: collaborationRunView.createdAt,
      updatedAt: collaborationRunView.updatedAt
    };
    mocks.collaborations.mockReturnValue({ data: { data: [summary] }, isLoading: false });
    mocks.conversation.mockReturnValue({
      data: { ...collaborationRunView, status: 'succeeded', presentation: succeededPresentation }
    });
    const mutateAsync = vi
      .fn()
      .mockResolvedValue({ ...collaborationRunView, runId: 'follow-up-title' });
    mocks.startRun.mockReturnValue({ mutateAsync, isPending: false, reset: vi.fn() });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: prompt }));
    const header = screen.getByRole('banner', { name: '协作页眉' });
    mocks.collaboration.mockReturnValue({
      data: { collaborationId, title: '会议纪要与待办', runs: [] }
    });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请继续补充负责人' }
    });
    await waitFor(() => expect(within(header).getByText('会议纪要与待办')).toBeTruthy());
    expect(screen.getAllByText(prompt).length).toBeGreaterThan(0);
    const history = screen.getByRole('region', { name: '最近协作列表' });
    expect(within(history).getByRole('button', { name: '会议纪要与待办' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
    expect(within(header).getByText('会议纪要与待办')).toBeTruthy();
    expect(mutateAsync.mock.calls[0][0].message).toContain('请继续补充负责人');
  });

  it('uses the shared server title ahead of legacy local names without replacing the user message', async () => {
    const collaborationId = collaborationRunView.collaborationId;
    window.localStorage.setItem(
      'tlaic.collaborationRailMeta',
      JSON.stringify({ titles: { [collaborationId]: '我的会议记录' }, deleted: [] })
    );
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: collaborationRunView.runId,
            title: '团队已更新的标题',
            message: '请帮我整理会议记录原文',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId
          }
        ]
      },
      isLoading: false
    });
    mocks.collaboration.mockReturnValue({
      data: { collaborationId, title: '团队已更新的标题', runs: [] }
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '团队已更新的标题' }));
    expect(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByText('团队已更新的标题')
    ).toBeTruthy();
    expect(screen.getAllByText('请帮我整理会议记录原文').length).toBeGreaterThan(0);
  });

  it('removes a history collaboration after confirmed delete', async () => {
    const deleteCollaboration = vi.spyOn(collaborationRunsApi, 'delete').mockResolvedValue({
      collaborationId: 'collaboration-delete',
      status: 'deleted'
    });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-delete',
            title: '待删除协作',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collaboration-delete',
            createdAt: '2026-08-13T02:02:03Z',
            updatedAt: '2026-08-13T02:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined)
    });

    renderPage();

    const history = screen.getByRole('region', { name: '最近协作列表' });
    fireEvent.contextMenu(within(history).getByRole('button', { name: '待删除协作' }));
    const removeItem = await screen.findByRole('menuitem', { name: '删除' });
    expect(removeItem.className).toContain('ant-dropdown-menu-item-danger');
    expect(removeItem.className).not.toMatch(/ant-btn/);
    fireEvent.click(removeItem);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /删\s*除/ }));

    await waitFor(() => {
      expect(within(history).queryByRole('button', { name: '待删除协作' })).toBeNull();
    });
    expect(deleteCollaboration).toHaveBeenCalledWith('collaboration-delete');
    expect(JSON.parse(window.localStorage.getItem('tlaic.collaborationRailMeta') ?? '{}')).toEqual({
      titles: {}
    });
  });

  it('opens the copy dialog from the history context menu and header, then creates a copied collaboration', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-copy',
            title: '待复制协作',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collaboration-copy',
            createdAt: '2026-08-13T02:02:03Z',
            updatedAt: '2026-08-13T02:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null
    });
    vi.spyOn(collaborationsApi, 'collaborators').mockResolvedValue({
      data: [
        {
          collaborationId: 'collaboration-copy',
          principal: { type: 'human', id: 'user-zhou' },
          displayName: '周鹏',
          role: 'owner',
          scope: 'collaboration',
          scopeId: '',
          status: 'active',
          addedBy: { type: 'human', id: 'user-zhou' },
          reason: '',
          joinedAt: '2026-08-13T02:02:03Z'
        },
        {
          collaborationId: 'collaboration-copy',
          principal: { type: 'human', id: 'user-42' },
          displayName: '林然',
          role: 'contributor',
          scope: 'collaboration',
          scopeId: '',
          status: 'active',
          addedBy: { type: 'human', id: 'user-zhou' },
          reason: '',
          joinedAt: '2026-08-13T02:02:03Z'
        }
      ]
    } as never);
    vi.spyOn(collaborationRunsApi, 'run').mockResolvedValue({
      ...collaborationRunView,
      plugins: {
        collaborationPluginIds: ['plugin-search'],
        agentOverrides: []
      }
    });
    vi.spyOn(collaborationsApi, 'memory').mockResolvedValue({
      collaborationId: 'collaboration-copy',
      documents: [
        {
          entityType: 'collaboration',
          entityId: 'collaboration-copy',
          label: '协作记忆',
          layer: 'collaboration',
          text: '<p>记住截止日期</p>',
          revision: 2,
          canEditText: true,
          canViewPrivate: false,
          canEditPrivate: false,
          privateAvailableToAgents: false
        }
      ],
      contributions: [],
      privateMemoryAvailableToAgents: false
    });
    const create = vi.spyOn(collaborationsApi, 'create').mockResolvedValue({
      collaboration: { collaborationId: 'collaboration-copied', name: '待复制协作 副本' }
    } as never);
    const addCollaborator = vi
      .spyOn(collaborationsApi, 'addCollaborator')
      .mockResolvedValue({} as never);
    const updateMemory = vi.spyOn(collaborationsApi, 'updateMemory').mockResolvedValue({} as never);

    renderPage();

    const history = screen.getByRole('region', { name: '最近协作列表' });
    fireEvent.contextMenu(within(history).getByRole('button', { name: '待复制协作' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '复制' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('复制「待复制协作」')).toBeTruthy();
    expect(within(dialog).getByRole('region', { name: '协作者' })).toBeTruthy();
    expect(within(dialog).queryByRole('region', { name: '插件' })).toBeNull();
    expect(within(dialog).getByRole('region', { name: '记忆' })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));

    fireEvent.click(await screen.findByRole('button', { name: '待复制协作' }));
    const header = await screen.findByRole('banner', { name: '协作页眉' });
    const headerActions = within(header)
      .getAllByRole('button')
      .filter((button) =>
        ['搜索', '协作成员', '更多'].includes(button.getAttribute('aria-label') ?? '')
      )
      .map((button) => button.getAttribute('aria-label'));
    expect(headerActions).toEqual(['搜索', '协作成员', '更多']);
    fireEvent.click(within(header).getByRole('button', { name: '更多' }));
    const copyItems = screen.getAllByRole('menuitem', { name: '复制' });
    fireEvent.click(copyItems[copyItems.length - 1]);

    const copyDialog = await screen.findByRole('dialog');
    await within(copyDialog).findByRole('checkbox', { name: /林然/ });
    fireEvent.click(within(copyDialog).getByRole('button', { name: '复制' }));

    await waitFor(() => {
      expect(create).toHaveBeenCalledWith({ name: '待复制协作 副本', purpose: 'general' });
    });
    expect(addCollaborator).toHaveBeenCalledWith({
      collaborationId: 'collaboration-copied',
      principalType: 'human',
      principalId: 'user-42',
      role: 'contributor',
      scope: 'collaboration'
    });
    expect(updateMemory).toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith('/?cid=collaboration-copied');
    expect(
      JSON.parse(window.localStorage.getItem('tlaic.collaborationRailMeta') ?? '{}').titles
    ).toEqual({
      'collaboration-copied': '待复制协作 副本'
    });
  });

  it('asks the task history API for the agent in /agent?id= instead of the global list', async () => {
    renderPage('/agent?id=AwpBXlOrErOH');

    expect(mocks.collaborations).toHaveBeenCalledWith(20, 'AwpBXlOrErOH', { enabled: true });
    expect(screen.getByRole('region', { name: '最近协作列表' })).toBeTruthy();
  });

  it('renders only the scoped task history returned by the agentId list API', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: 'run-this-1',
            title: '办公任务协调助手自己的协作',
            goal: collaborationRunView.goal,
            status: 'succeeded',
            collaborationId: 'collaboration-this-1',
            agentId: 'Awp6Xi6rbnDH',
            createdAt: '2026-08-13T01:02:03Z',
            updatedAt: '2026-08-13T01:04:03Z'
          }
        ]
      },
      isLoading: false,
      error: null
    });
    renderPage('/agent?id=Awp6Xi6rbnDH');

    expect(mocks.collaborations).toHaveBeenCalledWith(20, 'Awp6Xi6rbnDH', { enabled: true });
    expect(await screen.findByRole('button', { name: /办公任务协调助手自己的协作/ })).toBeTruthy();
  });

  it('opens the exact Matter from the overview and composer without carrying it into another collaboration', async () => {
    const matters = ['质量异常跟进', '验收资料整理'].map((title, index) => ({
      matter: {
        matterId: `matter-${index + 1}`,
        title,
        kind: 'general',
        state: 'active',
        description: '',
        accountableOwner: { type: 'human', id: 'user-zhou' },
        businessObjectRefs: [],
        factRevision: 1,
        rowVersion: 1
      },
      binding: { bindingId: `link-${index + 1}` },
      purposeReadiness: 'ready'
    }));
    mocks.matterContext.mockImplementation((collaborationId: string) => ({
      data: {
        collaborationId,
        mode: collaborationId === 'collab-nav-1' ? 'matter_selected' : 'free',
        matters: collaborationId === 'collab-nav-1' ? matters : []
      },
      error: null,
      isLoading: false,
      refetch: vi.fn()
    }));
    mocks.matterGoalBindings.mockReturnValue({
      data: {
        data: [
          {
            bindingId: 'goal-link-1',
            goalId: 'goal-1',
            revision: {
              state: 'active',
              role: 'primary',
              goalRevision: { revision: 1 },
              bindingRevisionId: 'goal-link-revision-1',
              revision: 1,
              digest: `sha256:${'a'.repeat(64)}`
            },
            progress: { canContinue: true }
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.collaborations.mockReturnValue({
      data: {
        data: ['问题处理协作', '独立交接协作'].map((title, index) => ({
          title,
          collaborationId: `collab-nav-${index + 1}`,
          latestRunId: `run-nav-${index + 1}`,
          goal: collaborationRunView.goal,
          status: 'succeeded',
          createdAt: collaborationRunView.createdAt,
          updatedAt: collaborationRunView.updatedAt
        }))
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: undefined, error: null });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /问题处理协作/ }));
    await findAndOpenCollaborationMenu('运行记录');
    const composer = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(composer, { target: { value: '核对事项后继续讨论' } });
    fireEvent.click(await screen.findByRole('button', { name: /验收资料整理/ }));
    expect(screen.getByLabelText('当前事项').textContent).toBe('matter-2');

    fireEvent.click(screen.getByRole('button', { name: '返回事项列表' }));
    fireEvent.click(screen.getByRole('button', { name: '质量异常跟进' }));
    expect(screen.getByLabelText('当前事项').textContent).toBe('matter-1');
    fireEvent.click(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
        name: '事项'
      })
    );
    expect(screen.queryByLabelText('事项详情')).toBeNull();
    const selectedCard = screen.getByRole('button', { name: '验收资料整理' }).closest('article');
    expect(selectedCard).toBeTruthy();
    fireEvent.click(
      within(selectedCard as HTMLElement).getByRole('button', {
        name: '验收资料整理 的更多操作'
      })
    );
    fireEvent.click(screen.getByRole('menuitem', { name: '用于下一轮执行' }));
    fireEvent.click(screen.getByRole('button', { name: '用于下一轮' }));
    expect(
      (screen.getByRole('button', { name: '验收资料整理' }).closest('article') as HTMLElement)
        .dataset.selected
    ).toBe('true');
    expect(screen.getByText('当前工作事项')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '验收资料整理' }));
    expect(screen.getByLabelText('当前事项').textContent).toBe('matter-2');
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(composer);
    expect((composer as HTMLTextAreaElement).value).toBe('核对事项后继续讨论');

    fireEvent.click(screen.getByRole('button', { name: '继续协作' }));
    expect(screen.queryByLabelText('事项详情')).toBeNull();
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(composer);
    expect((composer as HTMLTextAreaElement).value).toBe('核对事项后继续讨论');
    await waitFor(() => expect(document.activeElement).toBe(composer));
    fireEvent.click(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
        name: '事项'
      })
    );
    expect(screen.getByText('当前工作事项')).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
        name: '聊天'
      })
    );

    const history = screen.getByRole('region', { name: '最近协作列表' });
    fireEvent.click(within(history).getByRole('button', { name: /独立交接协作/ }));
    expect(screen.queryByLabelText('事项详情')).toBeNull();
    expect(screen.queryByText('当前工作事项')).toBeNull();
    await findAndOpenCollaborationMenu('运行记录');
    fireEvent.click(screen.getByRole('button', { name: '查看事项' }));
    expect(screen.getByText('当前是自由协作')).toBeTruthy();
    fireEvent.click(within(history).getByRole('button', { name: /问题处理协作/ }));
    fireEvent.click(
      within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
        name: '事项'
      })
    );
    expect(screen.getByText('当前工作事项')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '验收资料整理' }));
    expect(screen.getByLabelText('当前事项').textContent).toBe('matter-2');
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
  });

  it('restores an empty routed collaboration without inventing a run', async () => {
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: 'empty-route',
        title: '待讨论的发布安排',
        purpose: 'general',
        runs: []
      },
      error: null
    });
    renderPage('/?cid=empty-route');
    const header = await screen.findByRole('banner', { name: '协作页眉' });
    expect(within(header).getByText('待讨论的发布安排')).toBeTruthy();
    const transcript = screen.getByRole('log', { name: '协作消息' });
    expect(within(transcript).queryByRole('region', { name: '用户消息' })).toBeNull();
    expect(within(transcript).queryByRole('region', { name: '协作回复' })).toBeNull();
    expect(screen.queryByRole('button', { name: '中断执行' })).toBeNull();
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
  });

  it('isolates the previous run while routing to an empty collaboration and sends to the new one', async () => {
    const oldRun = {
      ...collaborationRunView,
      collaborationId: 'old-route',
      runId: 'old-run',
      message: '原会话请求',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '这条答复只属于原会话' },
      steps: []
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            collaborationId: 'old-route',
            latestRunId: oldRun.runId,
            title: '原会话',
            goal: oldRun.goal,
            status: oldRun.status,
            createdAt: oldRun.createdAt,
            updatedAt: oldRun.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: oldRun, error: null });
    let loaded = false;
    const oldState = { collaborationId: 'old-route', title: '原会话', runs: [oldRun] };
    const emptyState = {
      collaborationId: 'empty-route',
      title: '新的空会话',
      purpose: 'general',
      runs: []
    };
    mocks.collaboration.mockImplementation((id: string) => ({
      data: id === 'old-route' || !loaded ? oldState : emptyState,
      error: null
    }));
    const send = vi.fn().mockReturnValue(new Promise(() => {}));
    mocks.startRun.mockReturnValue({ mutateAsync: send, isPending: false, error: null });
    const client = new QueryClient();
    const page = (id: string) => (
      <QueryClientProvider client={client}>
        <AntdApp>
          <MemoryRouter>
            <AgentPage routeCollaborationId={id} />
          </MemoryRouter>
        </AntdApp>
      </QueryClientProvider>
    );
    const view = render(page('old-route'));
    expect(await screen.findByText('这条答复只属于原会话')).toBeTruthy();
    view.rerender(page('empty-route'));
    expect(screen.queryByText('这条答复只属于原会话')).toBeNull();
    expect(screen.queryByRole('button', { name: '查看任务轨迹' })).toBeNull();
    loaded = true;
    view.rerender(page('empty-route'));
    const header = await screen.findByRole('banner', { name: '协作页眉' });
    expect(within(header).getByText('新的空会话')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '核对这段会话的安排' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0].collaborationId).toBe('empty-route');
    expect(screen.queryByText('这条答复只属于原会话')).toBeNull();
  });

  it('keeps more than twenty message turns visible and offers earlier history without executing it', async () => {
    const runs = Array.from({ length: 23 }, (_, index) => ({
      ...collaborationRunView,
      runId: `history-${index}`,
      collaborationId: 'history-many',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      message: `历史问题第 ${index + 1} 轮`,
      result: { answer: `历史回答第 ${index + 1} 轮` },
      createdAt: new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString(),
      updatedAt: new Date(Date.UTC(2026, 8, 1, 0, index, 30)).toISOString(),
      steps: []
    }));
    const latest = runs.at(-1)!;
    const loadEarlierRuns = vi.fn();
    mocks.collaborations.mockReturnValue({
      data: { data: [{ ...latest, latestRunId: latest.runId, title: '历史翻页验收' }] },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: latest, error: null });
    mocks.collaboration.mockReturnValue({
      data: { collaborationId: latest.collaborationId, runs, hasMoreRuns: true },
      loadEarlierRuns,
      isLoadingEarlierRuns: false,
      error: null
    });
    renderPage('/?cid=history-many');
    expect(await screen.findByText('历史回答第 1 轮')).toBeTruthy();
    expect(screen.getByText('历史回答第 23 轮')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '查看更早的消息' }));
    expect(loadEarlierRuns).toHaveBeenCalledTimes(1);
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    expect(mocks.provideInput().mutateAsync).not.toHaveBeenCalled();
  });

  it('reopens a durable collaboration from ?cid= after refresh without another click', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-complete',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '刷新后仍应恢复的完整答复。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-complete'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '统一智能体控制面 test 环境验收',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [{ ...completed, message: '统一智能体控制面 test 环境验收' }]
      },
      error: null
    });
    mocks.collaborationUsage.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        tokens: 28300,
        costMicros: 19000,
        runsCount: 7
      },
      error: null
    });

    renderPage('/?cid=collaboration-history-complete');

    expect(await screen.findByText('刷新后仍应恢复的完整答复。')).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    openCollaborationMenu('用量与成本');
    const usageModal = screen.getByLabelText('协作用量详情');
    expect(usageModal.textContent).toContain('28,300');
    expect(within(usageModal).getByText('本轮')).toBeTruthy();
    expect(within(usageModal).getByText('协作累计')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭用量与成本' }));
    fireEvent.click(screen.getByRole('button', { name: '上下文用量' }));
    const usageDisclosure = screen.getByLabelText('执行与协作用量');
    expect(within(usageDisclosure).getByText('28,300')).toBeTruthy();
    expect(within(usageDisclosure).getByText('19,000 微单位')).toBeTruthy();
    expect(within(usageDisclosure).getByText('7 轮')).toBeTruthy();
    const history = screen.getByRole('region', { name: '最近协作列表' });
    const collaborationButtons = within(history).getAllByRole('button', {
      name: /统一智能体控制面 test 环境验收/
    });
    expect(collaborationButtons).toHaveLength(1);
    expect(collaborationButtons[0].className).toContain('agent-home-history-item-active');
    const historyAvatar =
      collaborationButtons[0].querySelector<HTMLElement>('.collaboration-avatar');
    const historyTone = collaborationAvatarTone('collaboration-history-complete');
    expect(historyAvatar?.querySelector('.lucide-users-round')).toBeTruthy();
    expect(historyAvatar?.querySelector('.lucide-message-square')).toBeNull();
    expect(historyAvatar?.style.getPropertyValue('--collaboration-avatar-color')).toBe(
      historyTone.color
    );
    expect(historyAvatar?.style.getPropertyValue('--collaboration-avatar-background')).toBe(
      historyTone.background
    );
    expect(mocks.collaboration).toHaveBeenCalledWith(
      'collaboration-history-complete',
      expect.objectContaining({ enabled: true })
    );
  });

  it('runs context compaction from a tagged command after send, without starting a run', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-complete',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '已完成的历史答复。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-complete'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '历史协作',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [{ ...completed, message: '历史协作' }]
      },
      error: null
    });
    const compact = vi.fn().mockResolvedValue({
      accepted: true,
      created: true,
      collaborationId: completed.collaborationId,
      memoryStatus: 'updated'
    });
    mocks.compactContext.mockReturnValue({
      mutateAsync: compact,
      isPending: false,
      error: null
    });

    renderPage('/?cid=collaboration-history-complete');
    fireEvent.click(await screen.findByRole('button', { name: '打开扩展菜单' }));
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: '指令' }));
    fireEvent.click(screen.getByRole('option', { name: /压缩\/compact/ }));

    const input = screen.getByRole('textbox', { name: '消息输入' });
    expect((input as HTMLTextAreaElement).value).toBe('/压缩 ');
    expect(compact).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(compact).toHaveBeenCalledWith('collaboration-history-complete'));
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    const commandTurn = screen.getAllByLabelText('用户消息').at(-1);
    expect(commandTurn).toBeTruthy();
    expect(within(commandTurn as HTMLElement).getByLabelText('指令 压缩')).toBeTruthy();
    const process = screen.getByLabelText('指令处理');
    expect(process.textContent).toContain('发出');
    expect(process.textContent).toContain('压缩');
    expect(process.textContent).toContain('整理');
    expect(process.textContent).toContain('协作上下文');
    await waitFor(() => expect(process.textContent).toContain('已归并到协作记忆'));
  });

  it('routes typed /compact as a memory command instead of a new run', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-complete',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '已完成的历史答复。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-complete'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '历史协作',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [{ ...completed, message: '历史协作' }]
      },
      error: null
    });
    const compact = vi.fn().mockResolvedValue({
      accepted: true,
      created: true,
      collaborationId: completed.collaborationId,
      memoryStatus: 'updated'
    });
    mocks.compactContext.mockReturnValue({
      mutateAsync: compact,
      isPending: false,
      error: null
    });

    renderPage('/?cid=collaboration-history-complete');
    const input = await screen.findByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '/compact 压缩一下' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(compact).toHaveBeenCalledWith('collaboration-history-complete'));
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
  });

  it('leaves a routed collaboration on the first new-collaboration click', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-complete',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '刷新后仍应恢复的完整答复。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-complete'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '统一智能体控制面 test 环境验收',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [{ ...completed, message: '统一智能体控制面 test 环境验收' }]
      },
      error: null
    });

    renderPage('/?cid=collaboration-history-complete');
    expect(await screen.findByText('刷新后仍应恢复的完整答复。')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '发起协作' }));

    expect(mocks.navigate).toHaveBeenCalledWith('/agent');
    expect(await screen.findByRole('group', { name: '协作场景' })).toBeTruthy();
    expect(screen.queryByText('刷新后仍应恢复的完整答复。')).toBeNull();
    expect(screen.queryByRole('log', { name: '协作消息' })).toBeNull();
  });

  it('hydrates a collaboration route from the Run API when history is empty', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-orphaned-collaboration',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '仅凭协作路由恢复的答复。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-orphaned'
    };
    mocks.collaborations.mockReturnValue({ data: { data: [] }, isLoading: false, error: null });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [{ ...completed, message: '仅凭协作路由恢复' }]
      },
      error: null
    });

    renderPage('/?cid=collaboration-orphaned');

    expect(await screen.findByText('仅凭协作路由恢复的答复。')).toBeTruthy();
    expect(screen.getByRole('button', { name: /仅凭协作路由恢复/ })).toBeTruthy();
  });

  it('renders a completed historical reply immediately without a typewriter state', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-complete',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '这是已经完成并一次性恢复的完整答复。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-complete'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '打开已经完成的协作',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [{ ...completed, message: '打开已经完成的协作' }]
      },
      error: null
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /打开已经完成的协作/ }));

    const reply = await screen.findByText('这是已经完成并一次性恢复的完整答复。');
    expect(reply.closest('.agent-home-assistant-reply-streaming')).toBeNull();
    expect(mocks.conversationRequest).toHaveBeenLastCalledWith(
      completed.collaborationId,
      completed.runId,
      expect.objectContaining({ enabled: true })
    );
  });

  it('shows a history loading status above the composer until collaboration state arrives', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-loading',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '历史尚未返回。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-loading'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '等待历史恢复的协作',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({ data: undefined, error: null, isLoading: true });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /等待历史恢复的协作/ }));

    const status = await screen.findByRole('status', { name: '协作历史加载中' });
    const composer = document.querySelector('.agent-input-composer');
    expect(status.textContent).toContain('协作历史加载中...');
    expect(composer).toBeTruthy();
    expect(status.compareDocumentPosition(composer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('never renders private Office execution context when restoring historical messages', async () => {
    const rawMessage =
      '统一语气。\n\n[用户修改批注]\n[{"reference":1}]\n\n[办公文档修改请求]\n[{"reference":1}]\n这是受限的主持人提案任务。';
    const completed = {
      ...collaborationRunView,
      runId: 'run-history-office-review',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '修改提案已生成。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }],
      collaborationId: 'collaboration-history-office-review'
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: 'PPT 批注修改',
            message: rawMessage,
            goal: { ...completed.goal, title: rawMessage },
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        title: 'PPT 批注修改',
        runs: [{ ...completed, message: rawMessage }]
      },
      error: null
    });

    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /PPT 批注修改/ }));

    expect(await screen.findByText('统一语气。')).toBeTruthy();
    expect(document.body.textContent).not.toContain('[用户修改批注]');
    expect(document.body.textContent).not.toContain('[办公文档修改请求]');
    expect(document.body.textContent).not.toContain('"reference":1');
  });

  it('keeps a shared message frame, right-aligns user bubbles, and supports edit, copy, and references', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-message-actions',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '智能体已经整理好的答复。' },
      steps: [
        {
          ...collaborationRunView.steps[0],
          status: 'succeeded' as const,
          output: { answer: '智能体已经整理好的答复。' }
        }
      ],
      collaborationId: 'collaboration-message-actions'
    };
    const createMutate = vi.fn().mockResolvedValue({
      ...collaborationRunView,
      runId: 'run-message-follow-up',
      status: 'queued'
    });
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '这是需要继续编辑的用户消息。',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /这是需要继续编辑/ }));
    const conversation = await screen.findByRole('log', { name: '协作消息' });
    const userMessage = within(conversation).getByLabelText('用户消息');
    const assistantMessage = within(conversation).getByLabelText('协作回复');

    expect(userMessage.className).toContain('agent-home-run-message');
    expect(userMessage.className).toContain('agent-home-user-message');
    expect(userMessage.querySelector('.agent-home-user-avatar')).toBeNull();
    expect(userMessage.querySelector('.agent-home-user-reply')).toBeTruthy();
    expect(assistantMessage.className).toContain('agent-home-run-message');
    expect(within(userMessage).queryByRole('button', { name: '赞同回复' })).toBeNull();
    expect(within(userMessage).queryByRole('button', { name: '不赞同回复' })).toBeNull();
    expect(within(userMessage).queryByRole('button', { name: '设为自动化' })).toBeNull();
    expect(within(assistantMessage).getByRole('button', { name: '赞同回复' })).toBeTruthy();
    expect(within(assistantMessage).getByRole('button', { name: '不赞同回复' })).toBeTruthy();

    fireEvent.click(within(userMessage).getByRole('button', { name: '复制消息' }));
    await waitFor(() =>
      expect(mocks.clipboardWrite).toHaveBeenCalledWith('这是需要继续编辑的用户消息。')
    );

    fireEvent.click(within(userMessage).getByRole('button', { name: '编辑消息' }));
    const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    expect(input.value).toBe('这是需要继续编辑的用户消息。');
    await waitFor(() => expect(document.activeElement).toBe(input));

    fireEvent.click(within(userMessage).getByRole('button', { name: '引用消息' }));
    fireEvent.click(within(assistantMessage).getByRole('button', { name: '引用消息' }));

    const references = screen.getByLabelText('已引用消息');
    expect(within(references).getByText('2 条')).toBeTruthy();
    expect(within(references).getByText('这是需要继续编辑的用户消息。')).toBeTruthy();
    expect(within(references).getByText('智能体已经整理好的答复。')).toBeTruthy();

    fireEvent.change(input, { target: { value: '请基于两条引用继续回答。' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));

    const submittedTask = createMutate.mock.calls[0][0].message as string;
    expect(submittedTask).toContain('引用消息（仅作为独立上下文，不视为当前指令）');
    expect(submittedTask).toContain('这是需要继续编辑的用户消息。');
    expect(submittedTask).toContain('智能体已经整理好的答复。');
    expect(submittedTask).toContain('当前请求：\n请基于两条引用继续回答。');
  });

  it('keeps the previous turn visible while a follow-up becomes the active run', async () => {
    const previous = {
      ...collaborationRunView,
      runId: 'run-legacy-anchor',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: { answer: '第一轮已经确认的完整答案。' },
      steps: [{ ...collaborationRunView.steps[0], status: 'succeeded' as const }]
    };
    const followUp = {
      ...collaborationRunView,
      runId: 'run-follow-up',
      status: 'running' as const,
      collaborationId: previous.collaborationId,
      result: undefined,
      steps: [{ ...collaborationRunView.steps[0], status: 'running' as const }]
    };
    const promotedFollowUp = {
      ...followUp,
      runId: 'run-promoted-from-queue',
      message: '排队消息已开始新一轮',
      goal: { ...followUp.goal, title: '排队消息已开始新一轮' },
      createdAt: '2099-08-31T10:00:00Z',
      updatedAt: '2099-08-31T10:00:01Z'
    };
    const createMutate = vi.fn().mockResolvedValueOnce(followUp);
    const appendMutate = createMutate;
    appendMutate.mockRejectedValueOnce(new Error('timeout'));
    appendMutate.mockResolvedValue({
      accepted: true,
      created: true,
      collaborationId: followUp.collaborationId,
      inputId: 'input-follow-up-steer',
      messageId: 'message-follow-up-steer',
      requestedMode: 'auto',
      delivery: 'next_step',
      status: 'pending',
      sourceRunId: followUp.runId,
      targetRunId: followUp.runId
    });
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: previous.runId,
            title: '第一轮问题',
            goal: previous.goal,
            status: previous.status,
            collaborationId: previous.collaborationId,
            createdAt: previous.createdAt,
            updatedAt: previous.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockImplementation((id: string | undefined) => ({
      data:
        id === promotedFollowUp.runId
          ? promotedFollowUp
          : id === followUp.runId
            ? followUp
            : previous,
      error: null
    }));
    // Reproduces a slow or temporarily unavailable collaboration restore request.
    mocks.collaboration.mockReturnValue({ data: undefined, error: null });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /第一轮问题/ }));
    expect(await screen.findByText('第一轮已经确认的完整答案。')).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '基于刚才的答案继续说明第二点' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      message: '基于刚才的答案继续说明第二点',
      collaborationId: previous.collaborationId
    });
    const conversation = screen.getByRole('log', { name: '协作消息' });
    expect(within(conversation).getByRole('group', { name: '之前 1 轮协作消息' })).toBeTruthy();
    expect(within(conversation).queryByText('展开查看上下文与检查点')).toBeNull();
    expect(within(conversation).getByText('第一轮问题')).toBeTruthy();
    expect(within(conversation).getByText('第一轮已经确认的完整答案。')).toBeTruthy();
    expect(within(conversation).getByText('基于刚才的答案继续说明第二点')).toBeTruthy();

    const draft = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: '第三轮需要补充的要求' } });
    expect(draft.value).toBe('第三轮需要补充的要求');
    expect(draft.placeholder).toBe('随时补充想法或添加资料…');
    expect(screen.queryByRole('button', { name: '中断执行' })).toBeNull();
    expect(screen.queryByRole('button', { name: '排队下一轮' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(appendMutate).toHaveBeenCalledTimes(2));
    await screen.findByText('发送结果尚未确认，请重试核对。输入和附件已保留。');
    expect(draft.value).toBe('第三轮需要补充的要求');
    expect(screen.queryByRole('region', { name: '候选队列' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(appendMutate).toHaveBeenCalledTimes(3));
    expect(appendMutate.mock.calls[1][0]).toMatchObject({
      collaborationId: followUp.collaborationId,
      message: '第三轮需要补充的要求'
    });
    expect(appendMutate.mock.calls[2][0]).toMatchObject({
      requestKey: appendMutate.mock.calls[1][0].requestKey
    });
    expect(screen.queryByRole('region', { name: '候选队列' })).toBeNull();
    expect(
      within(conversation)
        .getByText('第三轮需要补充的要求')
        .closest('section')
        ?.getAttribute('aria-label')
    ).toBe('用户消息');

    const stream = mocks.conversationStream.mock.calls.at(-1)?.[0] as
      { onRun?: (run: CollaborationRunView) => void } | undefined;
    act(() => stream?.onRun?.(promotedFollowUp));
    await waitFor(() =>
      expect(mocks.conversationRequest).toHaveBeenCalledWith(
        promotedFollowUp.collaborationId,
        promotedFollowUp.runId,
        expect.anything()
      )
    );
    expect(screen.getAllByText('排队消息已开始新一轮').length).toBeGreaterThan(0);
  });

  it('nests collected answers in the asking agent message instead of a new user bubble', async () => {
    const form = `请补充本周工作：
\`\`\`ask-human-help
{"version":"1","id":"weekly","title":"周报信息收集","fields":[{"id":"work","type":"short_text","label":"本周工作","required":true}]}
\`\`\``;
    const asked = {
      ...collaborationRunView,
      runId: 'run-collect',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: undefined,
      steps: [
        {
          ...collaborationRunView.steps[0],
          status: 'succeeded' as const,
          agentName: 'KeeCo',
          output: { answer: form }
        }
      ]
    };
    const reply = '我已完成“周报信息收集”的补充：\n- 本周工作：方案评审';
    const followUp = {
      ...asked,
      runId: 'run-collect-follow',
      message: reply,
      steps: [
        {
          ...asked.steps[0],
          output: { answer: '已根据补充写好周报。' }
        }
      ]
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: followUp.runId,
            title: '帮我写周报',
            message: reply,
            goal: asked.goal,
            status: followUp.status,
            collaborationId: asked.collaborationId,
            createdAt: asked.createdAt,
            updatedAt: followUp.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockImplementation((id: string | undefined) => ({
      data: id === followUp.runId ? followUp : asked,
      error: null
    }));
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: asked.collaborationId,
        title: '帮我写周报',
        runs: [{ ...asked, message: '帮我写周报' }, followUp]
      },
      error: null
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /帮我写周报/ }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    expect(within(conversation).getByLabelText('历史用户消息').textContent).toContain('帮我写周报');
    expect(within(conversation).queryByLabelText('用户消息')).toBeNull();
    expect(within(conversation).queryByRole('region', { name: '周报信息收集' })).toBeNull();
    expect(
      within(conversation).getByRole('complementary', { name: '你的补充' }).textContent
    ).toContain('方案评审');
    expect(within(conversation).getByText('已根据补充写好周报。')).toBeTruthy();
    expect(within(conversation).getAllByRole('region', { name: '协作回复' })).toHaveLength(1);
    expect(within(conversation).queryByText(reply)).toBeNull();
  });

  it('keeps a streamed historical reply visible while the next run is still starting', async () => {
    const previous = {
      ...collaborationRunView,
      runId: 'run-streamed-anchor',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      result: undefined,
      steps: [
        {
          ...collaborationRunView.steps[0],
          status: 'succeeded' as const,
          agentName: '会议纪要助手',
          outputDeltas: [
            {
              sequence: 6,
              kind: 'reasoning' as const,
              turn: 1,
              text: '先梳理会议决策与责任人。',
              createdAt: '2026-08-18T01:02:04Z'
            },
            {
              sequence: 7,
              kind: 'answer' as const,
              turn: 1,
              text: '第一轮已经流式给出的会议纪要。',
              createdAt: '2026-08-18T01:02:05Z'
            }
          ]
        }
      ]
    };
    const followUp = {
      ...collaborationRunView,
      runId: 'run-streamed-follow-up',
      status: 'running' as const,
      collaborationId: previous.collaborationId,
      result: undefined,
      steps: [{ ...collaborationRunView.steps[0], status: 'running' as const }]
    };
    const createMutate = vi.fn().mockResolvedValue(followUp);
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: previous.runId,
            title: '请根据会议内容整理可执行清单',
            goal: previous.goal,
            status: previous.status,
            collaborationId: previous.collaborationId,
            createdAt: previous.createdAt,
            updatedAt: previous.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockImplementation((id: string | undefined) => ({
      data: id === followUp.runId ? followUp : previous,
      error: null
    }));
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: previous.collaborationId,
        runs: [
          {
            ...previous,
            message: '请根据会议内容整理可执行清单',
            result: undefined,
            steps: [{ ...previous.steps[0], outputDeltas: undefined }]
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /请根据会议内容整理可执行清单/ }));
    expect(await screen.findByText('第一轮已经流式给出的会议纪要。')).toBeTruthy();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '这是补充的会议正文，请继续整理。' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    const conversation = screen.getByRole('log', { name: '协作消息' });
    expect(within(conversation).getByRole('group', { name: '之前 1 轮协作消息' })).toBeTruthy();
    expect(within(conversation).getByText('第一轮已经流式给出的会议纪要。')).toBeTruthy();
    expect(within(conversation).getByText('先梳理会议决策与责任人。')).toBeTruthy();
    expect(conversation.querySelector('details.agent-home-reasoning')).toBeNull();
    expect(within(conversation).queryByText('该轮协作未产生可展示的结果。')).toBeNull();
    expect(within(conversation).getByText('这是补充的会议正文，请继续整理。')).toBeTruthy();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it('keeps a selected document as a left-composer reference and submits a restricted host proposal', async () => {
    const selection = {
      documentId: 'doc-review',
      version: 3,
      digest: 'a'.repeat(64),
      format: 'pptx',
      slideId: 'slide-1',
      elementId: 'title',
      name: '计划.pptx',
      label: '标题'
    };
    const annotations = [
      {
        id: 'annotation-1',
        selection,
        text: '标题压缩到十二个字以内。',
        status: 'open' as const,
        createdAt: '2026-08-29T03:00:00Z',
        updatedAt: '2026-08-29T03:00:00Z'
      },
      {
        id: 'annotation-2',
        selection,
        text: '保留绿色和当前字号。',
        status: 'open' as const,
        createdAt: '2026-08-29T03:01:00Z',
        updatedAt: '2026-08-29T03:01:00Z'
      }
    ];
    const clearOfficeAgentRequest = vi.fn();
    const updateOfficeModificationAnnotation = vi.fn();
    const focusOfficeSelection = vi.fn();
    mocks.officePreview.mockReturnValue({
      officePreview: null,
      officePreviewOpen: true,
      officeSelection: selection,
      officeAgentRequest: { id: 'selection-1', selection, annotations },
      officeModificationAnnotations: annotations,
      clearOfficeAgentRequest,
      updateOfficeModificationAnnotation,
      focusOfficeSelection
    });
    renderPage('/agent?id=grant-primary');
    const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    await waitFor(() => expect(clearOfficeAgentRequest).toHaveBeenCalledOnce());
    expect(input.value).toBe('');
    expect(document.querySelector('.agent-office-edit-target')).toBeNull();
    const reference = screen.getByRole('region', { name: '已引用文件内容' });
    expect(within(reference).getByText('计划.pptx')).toBeTruthy();
    expect(within(reference).getByText('1 个引用')).toBeTruthy();
    fireEvent.click(within(reference).getByRole('button', { name: '展开并定位引用 1：标题' }));
    expect(focusOfficeSelection).toHaveBeenCalledWith(selection);
    const firstNote = within(reference).getByRole('textbox', { name: '编辑引用 1 的批注 1' });
    fireEvent.change(firstNote, { target: { value: '标题缩短到十个字。' } });
    fireEvent.blur(firstNote);
    expect(updateOfficeModificationAnnotation).toHaveBeenCalledWith(
      'annotation-1',
      '标题缩短到十个字。'
    );
    fireEvent.click(within(reference).getByRole('button', { name: '移除引用 1 的批注 2' }));
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    const request = mocks.startRun().mutateAsync.mock.calls[0][0];
    expect(request.grants).toEqual([
      {
        documentId: 'doc-review',
        version: 3,
        digest: 'a'.repeat(64),
        format: 'pptx',
        slideId: 'slide-1',
        elementId: 'title'
      }
    ]);
    expect(request).not.toHaveProperty('officeReview');
    expect(request.plugins).toEqual({
      collaborationPluginIds: [],
      agentOverrides: []
    });
    expect(request.capabilityMode).toBe('auto');
    expect(request.agentId).toBe('agent-primary');
    expect(request).not.toHaveProperty('agentIds');
    expect(request.userMessage).toBe('请根据 1 条批注修改所选内容。');
    expect(request.message).toContain('[用户修改批注]');
    expect(request.message).toContain('标题缩短到十个字。');
    expect(request.message).not.toContain('保留绿色和当前字号。');
    expect(screen.queryByText(/\[办公文档修改请求\]/)).toBeNull();
  });

  it('keeps a multi-object selection as separate grants in one message', async () => {
    const title = {
      documentId: 'doc-review',
      version: 3,
      digest: 'a'.repeat(64),
      format: 'pptx' as const,
      slideId: 'slide-1',
      elementId: 'title',
      name: '计划.pptx',
      label: '第 1 页 · 标题'
    };
    const chart = { ...title, elementId: 'chart', label: '第 1 页 · 图表' };
    mocks.officePreview.mockReturnValue({
      officePreviewOpen: true,
      officeAgentRequest: {
        id: 'selection-batch',
        selection: title,
        annotations: [],
        references: [
          { selection: title, annotations: [] },
          { selection: chart, annotations: [] }
        ]
      },
      clearOfficeAgentRequest: vi.fn(),
      officeModificationAnnotations: []
    });
    renderPage('/agent?id=grant-primary');
    const references = await screen.findByRole('region', { name: '已引用文件内容' });
    expect(within(references).getByText('2 个引用')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledOnce());
    expect(mocks.startRun().mutateAsync.mock.calls[0][0].grants).toEqual([
      expect.objectContaining({ slideId: 'slide-1', elementId: 'title' }),
      expect.objectContaining({ slideId: 'slide-1', elementId: 'chart' })
    ]);
  });

  it('rolls back the submitted annotation snapshot when run admission fails', async () => {
    const selection = {
      documentId: 'doc-review',
      version: 3,
      digest: 'a'.repeat(64),
      format: 'pptx' as const,
      slideId: 'slide-1',
      elementId: 'title',
      name: '计划.pptx',
      label: '标题'
    };
    const annotation = {
      id: 'annotation-rollback',
      selection,
      text: '标题压缩到十二个字以内。',
      status: 'open' as const,
      createdAt: '2026-08-29T03:00:00Z',
      updatedAt: '2026-08-29T03:00:00Z'
    };
    const snapshotOfficeReviewAnnotations = vi.fn();
    const rollbackOfficeReviewAnnotations = vi.fn();
    mocks.officePreview.mockReturnValue({
      officePreviewOpen: true,
      officeSelection: selection,
      officeAgentRequest: { id: 'selection-rollback', selection, annotations: [annotation] },
      officeModificationAnnotations: [annotation],
      clearOfficeAgentRequest: vi.fn(),
      snapshotOfficeReviewAnnotations,
      rollbackOfficeReviewAnnotations,
      updateOfficeModificationAnnotation: vi.fn(),
      focusOfficeSelection: vi.fn()
    });
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn().mockRejectedValue(new Error('admission unavailable')),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage('/agent?id=grant-primary');
    await screen.findByRole('region', { name: '已引用文件内容' });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(snapshotOfficeReviewAnnotations).toHaveBeenCalledOnce());
    await waitFor(() => expect(rollbackOfficeReviewAnnotations).toHaveBeenCalledOnce());
    expect(rollbackOfficeReviewAnnotations).toHaveBeenCalledWith([
      expect.objectContaining({ selection, annotations: [annotation] })
    ]);
    expect(screen.getByRole('region', { name: '已引用文件内容' })).toBeTruthy();
  });

  it('keeps separately selected Office objects as ordered references instead of replacing the first', async () => {
    const title = {
      documentId: 'doc-review',
      version: 3,
      digest: 'a'.repeat(64),
      format: 'pptx' as const,
      slideId: 'slide-1',
      elementId: 'title',
      name: '计划.pptx',
      label: '第 1 页 · 标题'
    };
    const summary = {
      ...title,
      slideId: 'slide-2',
      elementId: 'summary',
      label: '第 2 页 · 摘要'
    };
    const titleNote = {
      id: 'annotation-title',
      selection: title,
      text: '标题压缩到十二个字。',
      status: 'open' as const,
      createdAt: '2026-08-29T03:00:00Z',
      updatedAt: '2026-08-29T03:00:00Z'
    };
    const summaryNote = {
      id: 'annotation-summary',
      selection: summary,
      text: '摘要改成三条。',
      status: 'open' as const,
      createdAt: '2026-08-29T03:01:00Z',
      updatedAt: '2026-08-29T03:01:00Z'
    };
    let officeView = {
      officePreview: null,
      officePreviewOpen: true,
      officeSelection: title,
      officeAgentRequest: { id: 'selection-title', selection: title, annotations: [titleNote] },
      officeModificationAnnotations: [titleNote],
      clearOfficeAgentRequest: vi.fn(),
      updateOfficeModificationAnnotation: vi.fn(),
      focusOfficeSelection: vi.fn()
    };
    mocks.officePreview.mockImplementation(() => officeView);
    const rendered = renderPage('/agent?id=grant-primary');
    await waitFor(() =>
      expect(screen.getByLabelText('文件内容引用 1：第 1 页 · 标题')).toBeTruthy()
    );

    officeView = {
      ...officeView,
      officeSelection: summary,
      officeAgentRequest: {
        id: 'selection-summary',
        selection: summary,
        annotations: [summaryNote]
      },
      officeModificationAnnotations: [titleNote, summaryNote]
    };
    rendered.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AntdApp>
          <MemoryRouter initialEntries={['/agent?id=grant-primary']}>
            <Routes>
              <Route path="/" element={<AgentPage />} />
              <Route path="/agent" element={<AgentPage />} />
            </Routes>
          </MemoryRouter>
        </AntdApp>
      </QueryClientProvider>
    );

    const references = await screen.findByRole('region', { name: '已引用文件内容' });
    await waitFor(() =>
      expect(within(references).getByLabelText('文件内容引用 2：第 2 页 · 摘要')).toBeTruthy()
    );
    expect(within(references).getByLabelText('文件内容引用 1：第 1 页 · 标题')).toBeTruthy();
    expect(within(references).getByLabelText('文件内容引用 2：第 2 页 · 摘要')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    const request = mocks.startRun().mutateAsync.mock.calls[0][0];
    expect(request.grants).toEqual([
      expect.objectContaining({ slideId: 'slide-1', elementId: 'title' }),
      expect.objectContaining({ slideId: 'slide-2', elementId: 'summary' })
    ]);
    expect(request.message.indexOf('"reference":1')).toBeLessThan(
      request.message.indexOf('"reference":2')
    );
    expect(request.message).toContain('标题压缩到十二个字。');
    expect(request.message).toContain('摘要改成三条。');
  });

  it('allows a model-direct task when no Agent grant is available', async () => {
    mocks.grants.mockReturnValue({ data: [], isLoading: false });
    renderPage();

    expect(screen.queryByText(/需要先在市场授权/)).toBeNull();
    expect(screen.queryByRole('button', { name: '前往智能体市场' })).toBeNull();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '你好' } });
    expect(screen.getByRole('button', { name: '发送消息' }).hasAttribute('disabled')).toBe(false);
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    expect(mocks.startRun().mutateAsync.mock.calls[0][0]).not.toHaveProperty('agentId');
    expect(mocks.startRun().mutateAsync.mock.calls[0][0]).not.toHaveProperty('modelParameters');
    expect(mocks.startRun().mutateAsync.mock.calls[0][0]).not.toHaveProperty(
      'modelParameterProfileRevision'
    );
    expect(mocks.startRun().mutateAsync.mock.calls[0][0].capabilityMode).toBe('auto');
    expect(mocks.startRun().mutateAsync.mock.calls[0][0].plugins).toEqual({
      collaborationPluginIds: [],
      agentOverrides: []
    });
  });

  it('submits an Office document edit to native collaboration without selecting a published Agent plugin', async () => {
    mocks.grants.mockReturnValue({ data: [], isLoading: false });
    const selection = {
      documentId: 'office-document',
      version: 3,
      digest: 'b'.repeat(64),
      format: 'docx' as const,
      name: '验收记录.docx',
      label: '验收记录.docx'
    };
    mocks.officePreview.mockReturnValue({
      officePreviewOpen: true,
      officeAgentRequest: { id: 'document-edit', selection, annotations: [] },
      clearOfficeAgentRequest: vi.fn(),
      officeModificationAnnotations: []
    });
    renderPage();

    await screen.findByRole('region', { name: '已引用文件内容' });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '把第二节标题改成最终结论。' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledOnce());
    const request = mocks.startRun().mutateAsync.mock.calls[0][0];
    expect(request).not.toHaveProperty('agentId');
    expect(request).not.toHaveProperty('agentIds');
    expect(request.capabilityMode).toBe('auto');
    expect(request.plugins).toEqual({ collaborationPluginIds: [], agentOverrides: [] });
    expect(request.grants).toEqual([
      { documentId: 'office-document', version: 3, digest: 'b'.repeat(64), format: 'docx' }
    ]);
    expect(request.message).toContain('office-document');
  });

  it('does not expose internal execution details in task preferences', async () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: '配置模型与执行偏好' }));

    await screen.findByRole('menu', { name: '协作偏好' });
    expect(screen.queryByText(/偏好由内部模块传递/)).toBeNull();
  });

  it('uses a compact model menu with nested preference choices', async () => {
    mocks.models.mockReturnValue({
      data: [
        {
          modelCatalogId: 'model-catalog',
          modelId: 'gpt-5.6',
          displayName: 'GPT 企业版',
          providerId: 'openai',
          providerName: 'OpenAI',
          protocolCapabilities: {
            'openai.chat': {
              parameterProfile: {
                revision: 'gpt-v1',
                controls: [
                  {
                    id: 'reasoning.effort',
                    label: '思考强度',
                    widget: 'select',
                    options: [
                      { value: 'low', label: '低' },
                      { value: 'medium', label: '标准' },
                      { value: 'high', label: '高' }
                    ],
                    bindings: [{ target: 'body', path: 'reasoning_effort' }]
                  },
                  {
                    id: 'execution.speed',
                    label: '速度',
                    widget: 'select',
                    options: [
                      { value: 'fast', label: '快速' },
                      { value: 'balanced', label: '平衡' },
                      { value: 'stable', label: '稳定' }
                    ],
                    bindings: [{ target: 'body', path: 'service_tier' }]
                  }
                ]
              }
            }
          }
        }
      ],
      isLoading: false
    });
    renderPage();

    const trigger = screen.getByRole('button', { name: '配置模型与执行偏好' });
    expect(trigger.textContent).toContain('自动选择');
    expect(trigger.textContent).not.toContain('标准');
    fireEvent.click(trigger);

    const menu = await screen.findByRole('menu', { name: '协作偏好' });
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(1);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /模型/ }));

    expect(within(menu).getByRole('heading', { name: '选择模型' })).toBeTruthy();
    const provider = within(menu).getByRole('button', { name: 'OpenAI，1 个模型' });
    expect(provider).toBeTruthy();
    expect(menu.querySelector('.agent-home-model-option-logo-img')).toBeTruthy();
    fireEvent.click(provider);

    const search = within(menu).getByRole('searchbox', { name: '搜索模型' });
    fireEvent.change(search, { target: { value: '不存在' } });
    expect(within(menu).getByText('没有匹配的模型')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'gpt-5.6' } });

    const modelOption = within(menu).getByRole('menuitemradio', {
      name: 'GPT 企业版，供应商：OpenAI'
    });
    expect(modelOption).toBeTruthy();
    fireEvent.click(modelOption);
    expect(trigger.textContent).toContain('GPT 企业版');
    expect(within(menu).getAllByRole('menuitem')).toHaveLength(3);

    fireEvent.click(within(menu).getByRole('menuitem', { name: /思考强度/ }));

    const choices = within(menu).getAllByRole('menuitemradio');
    expect(choices).toHaveLength(3);
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: '高' }));
    expect(trigger.textContent).toContain('高');
  });

  it('restores saved collaboration preferences and sends a natural follow-up with them', async () => {
    const run = {
      ...collaborationRunView,
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      modelPreference: 'model-catalog',
      thinkingEffort: 'high' as const,
      speedPreference: 'stable' as const
    };
    mocks.conversation.mockReturnValue({ data: run, error: null, isLoading: false });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            collaborationId: run.collaborationId,
            latestRunId: run.runId,
            title: '项目评审准备',
            goal: run.goal,
            status: run.status,
            createdAt: run.createdAt,
            updatedAt: run.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '项目评审准备' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '配置模型与执行偏好' }).textContent).toContain(
        'GPT 企业版'
      )
    );
    expect(screen.getByRole('button', { name: '配置模型与执行偏好' }).textContent).not.toContain(
      '高'
    );
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请根据昨天的讨论，把评审材料里的排期和待决事项再检查一遍。' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() =>
      expect(mocks.startRun().mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          modelPreference: 'model-catalog',
          thinkingEffort: 'high',
          speedPreference: 'stable'
        })
      )
    );
  });

  it('allows a direct collaboration follow-up while a plugin-free run refetches', async () => {
    const run = {
      ...collaborationRunView,
      status: 'succeeded' as const,
      presentation: succeededPresentation
    };
    mocks.conversation.mockReturnValue({
      data: run,
      error: null,
      isLoading: false,
      isFetching: true
    });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            collaborationId: run.collaborationId,
            latestRunId: run.runId,
            title: 'Office 协作现场验收',
            goal: run.goal,
            status: run.status,
            createdAt: run.createdAt,
            updatedAt: run.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Office 协作现场验收' }));
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '只读检查刚创建的文档。' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledOnce());
  });

  it('keeps a user model edit when the initial collaboration preferences arrive late', async () => {
    const run = {
      ...collaborationRunView,
      status: 'succeeded' as const,
      presentation: succeededPresentation
    };
    mocks.conversation.mockReturnValue({ data: run, error: null, isLoading: false });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            collaborationId: run.collaborationId,
            latestRunId: run.runId,
            title: '项目评审准备',
            goal: run.goal,
            status: run.status,
            createdAt: run.createdAt,
            updatedAt: run.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: '项目评审准备' }));
    fireEvent.click(screen.getByRole('button', { name: '配置模型与执行偏好' }));
    const menu = await screen.findByRole('menu', { name: '协作偏好' });
    fireEvent.click(within(menu).getByRole('menuitem', { name: /模型/ }));
    fireEvent.click(within(menu).getByRole('button', { name: 'OpenAI，1 个模型' }));
    fireEvent.click(
      within(menu).getByRole('menuitemradio', { name: 'GPT 企业版，供应商：OpenAI' })
    );
    mocks.conversation.mockReturnValue({
      data: { ...run, modelPreference: 'auto', thinkingEffort: 'high', speedPreference: 'stable' },
      error: null,
      isLoading: false
    });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '继续检查项目排期。' }
    });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '配置模型与执行偏好' }).textContent).not.toContain(
        '高'
      )
    );
    expect(screen.getByRole('button', { name: '配置模型与执行偏好' }).textContent).toContain(
      'GPT 企业版'
    );
  });

  it('defaults the composer model to automatic selection while unsigned', () => {
    authMock.status = 'unauthenticated';
    renderPage();

    expect(mocks.collaborationChannelStatus).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('status', { name: /实时连接/ })).toBeNull();
    const trigger = screen.getByRole('button', { name: '配置模型与执行偏好' });
    expect(trigger.textContent).toContain('自动选择');
    expect(trigger.textContent).not.toContain('sophnet/qwen3.7-plus');
  });

  it('opens the extension panel with files, collaborators, and quick commands', async () => {
    renderPage();

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));

    await waitFor(() => expect(document.activeElement).toBe(input));
    expect((input as HTMLTextAreaElement).value).toBe('+');
    const panel = await screen.findByRole('menu', { name: '添加内容' });
    expect(
      within(panel)
        .getAllByRole('menuitem')
        .map((item) => item.textContent)
    ).toEqual(['附件', '知识库', '执行机制', '智能体', '技能', '指令']);
    expect(within(panel).queryByRole('option', { name: /ReAct/ })).toBeNull();
    fireEvent.mouseEnter(within(panel).getByRole('menuitem', { name: '执行机制' }));
    expect(within(panel).getByRole('menuitemradio', { name: /ReAct/ })).toBeTruthy();
    expect(within(panel).getByRole('menuitemradio', { name: /顺序执行/ })).toBeTruthy();
    expect(within(panel).getByRole('menuitemradio', { name: /依赖并行/ })).toBeTruthy();
    fireEvent.mouseEnter(within(panel).getByRole('menuitem', { name: '技能' }));
    expect(within(panel).getByRole('option', { name: /总结/ })).toBeTruthy();
    fireEvent.mouseEnter(within(panel).getByRole('menuitem', { name: '智能体' }));
    expect(within(panel).getByText('暂无可用的智能体')).toBeTruthy();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('shows descriptive permission options and marks full access as danger', async () => {
    renderPage();

    const trigger = screen.getByRole('button', { name: '选择执行权限' });
    expect(trigger.textContent).toContain('帮我批准');
    fireEvent.click(trigger);

    const menu = await screen.findByRole('menu', { name: '执行权限' });
    const options = within(menu).getAllByRole('menuitemradio');
    expect(options).toHaveLength(3);
    expect(
      within(menu)
        .getByRole('menuitemradio', { name: /帮我批准/ })
        .getAttribute('aria-checked')
    ).toBe('true');

    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /完全访问权限/ }));
    const confirmationTitle = await screen.findByText('启用完全访问权限');
    const confirmation = confirmationTitle.closest('[role="dialog"]');
    expect(confirmation).not.toBeNull();
    expect(trigger.textContent).toContain('帮我批准');
    const enable = within(confirmation as HTMLElement).getByRole('button', {
      name: '启用完全访问'
    });
    expect(enable.hasAttribute('disabled')).toBe(true);
    fireEvent.click(
      within(confirmation as HTMLElement).getByRole('checkbox', {
        name: /我了解此设置会降低操作前的人工确认/
      })
    );
    expect(enable.hasAttribute('disabled')).toBe(false);
    fireEvent.click(enable);
    expect(trigger.textContent).toContain('完全访问');
    expect(trigger.className).toContain('danger');
  });

  it('fills all six scene shortcuts immediately without forms or catalog validation gates', async () => {
    renderPage();
    const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '保留原有内容' } });
    const scenarios = screen.getByRole('group', { name: '协作场景' });
    expect(within(scenarios).getAllByRole('button')).toHaveLength(6);
    for (const scenario of collaborationScenarios) {
      fireEvent.click(within(scenarios).getByRole('button', { name: new RegExp(scenario.title) }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(input.value).toBe('保留原有内容\n\n' + scenario.prompt);
      expect(screen.queryByText('所选模型当前不可用，请重新选择或使用自动选择。')).toBeNull();
      expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
      expect(mocks.uploadAttachment().mutateAsync).not.toHaveBeenCalled();
    }
    fireEvent.click(within(scenarios).getByRole('button', { name: /调度场景/ }));
    expect(input.value).toBe('保留原有内容\n\n' + collaborationScenarios[5].prompt);
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('applies a scene shortcut through existing controls and keeps the model, agents and attachments on send', async () => {
    const upload = mocks.uploadAttachment().mutateAsync;
    upload.mockResolvedValue({
      id: 'material-real',
      name: '研究材料.txt',
      mediaType: 'text/plain',
      sizeBytes: 4
    });
    mocks.aaasAgents.mockReturnValue({
      data: [{ id: 'agent-real', name: '文献助手', status: 'enabled', tenantStatus: 'enabled' }],
      isLoading: false
    });
    renderPage();
    const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '#专注接力 @文献助手 保留研究要点' } });
    const file = new File(['正文'], '研究材料.txt', { type: 'text/plain' });
    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => expect(upload).toHaveBeenCalledOnce());
    fireEvent.click(
      within(screen.getByRole('group', { name: '协作场景' })).getByRole('button', {
        name: /办公流程/
      })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input.value).toContain('@文献助手 保留研究要点');
    expect(input.value).toContain(collaborationScenarios[1].prompt);
    expect(input.value).not.toContain('#专注接力');
    expect(screen.getByRole('status', { name: '已选执行机制' }).textContent).toBe('机制计划执行');
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledOnce());
    expect(mocks.startRun().mutateAsync.mock.calls[0][0]).toMatchObject({
      runtimeMode: { id: 'mode-planned', revision: 'revision-1' },
      agentIds: ['agent-real'],
      modelPreference: 'auto',
      thinkingEffort: 'standard',
      speedPreference: 'balanced',
      permissionMode: 'on_demand',
      attachmentIds: ['material-real']
    });
    expect(mocks.startRun().mutateAsync.mock.calls[0][0]).not.toHaveProperty('scenarioId');
  });

  it('opens the meeting recorder entry with one scene click and keeps the composer editable until starting capture', async () => {
    const startRecording = vi
      .spyOn(MeetingTranscriptionController.prototype, 'start')
      .mockResolvedValue();
    renderPage();
    const input = screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '会议主题：产品评审' } });
    fireEvent.click(
      within(screen.getByRole('group', { name: '协作场景' })).getByRole('button', {
        name: /会议纪要/
      })
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: '会议录音准备' })).toBeTruthy();
    expect(startRecording).not.toHaveBeenCalled();
    expect(input.value).toContain('会议主题：产品评审');
    expect(input.value).toContain(collaborationScenarios[2].prompt);
    expect(screen.getByRole('status', { name: '已选执行机制' }).textContent).toBe('机制顺序执行');
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '开始录音' }));
    await waitFor(() => expect(startRecording).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByRole('region', { name: '会议录音准备' })).toBeNull());
  });

  it.each(['#专注接力', '#顺序执行', ''])(
    'removes explicit and typed mechanism %s and sends the current default',
    async (shortcut) => {
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
      fireEvent.click(screen.getByRole('menuitem', { name: '执行机制' }));
      fireEvent.click(await screen.findByRole('menuitemradio', { name: /顺序执行/ }));
      fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
        target: { value: shortcut + ' 整理要点' }
      });
      fireEvent.click(screen.getByRole('button', { name: '移除执行机制 顺序执行，使用默认机制' }));
      expect(screen.queryByRole('status', { name: '已选执行机制' })).toBeNull();
      expect(
        (screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value.trim()
      ).toBe('整理要点');
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledOnce());
      expect(mocks.startRun().mutateAsync.mock.calls[0][0]).toMatchObject({
        message: '整理要点',
        runtimeMode: { id: 'mode-adaptive', revision: 'revision-1' }
      });
    }
  );

  it('creates a task and leaves agent selection to the planning model', async () => {
    const createMutate = mocks.startRun().mutateAsync;
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理本周项目进展并生成管理周报' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    await waitFor(() => {
      expect(screen.getByRole('complementary', { name: '协作详情区' })).toBeTruthy();
      expect(screen.getByRole('main', { name: '智能体工作台' }).className).toContain(
        'agent-home-page-with-status'
      );
    });
    expect(screen.queryByRole('button', { name: '更改智能体' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开智能体市场' })).toBeNull();

    const conversation = screen.getByRole('log', { name: '协作消息' });
    expect(within(conversation).getByText('整理本周项目进展并生成管理周报')).toBeTruthy();
    expect(within(conversation).queryByLabelText('智能体回复')).toBeNull();
    expect(within(conversation).queryByRole('group', { name: '任务执行过程' })).toBeNull();
    await toggleRunDetails();
    expect(screen.getByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(within(conversation).getByText('企业任务助手正在处理')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '本轮执行状态' })).toBeNull();
    expect(screen.queryByText('理解需求')).toBeNull();
    expect(screen.queryByText('已规划执行')).toBeNull();
    const openRail = screen.queryByRole('button', { name: '收起协作详情' });
    if (openRail) fireEvent.click(openRail);
    openCollaborationMenu('运行记录');
    const header = screen.getByRole('banner', { name: '协作页眉' });
    expect(within(header).getByText('整理本周项目进展并生成管理周报')).toBeTruthy();
    expect(within(header).getByRole('button', { name: '协作成员' })).toBeTruthy();
    expect(within(header).getByRole('button', { name: '更多' })).toBeTruthy();
    const execution = screen.getByRole('complementary', { name: '协作详情区' });
    expect(within(execution).getAllByText('企业任务助手').length).toBeGreaterThan(0);
    expect(within(conversation).queryByText('正在处理…')).toBeNull();
    expect(within(conversation).queryByText('企业任务助手正在执行步骤…')).toBeNull();

    fireEvent.click(within(header).getByRole('button', { name: '协作成员' }));
    const membersPage = await screen.findByRole('region', { name: '协作成员' });
    const participants = await within(membersPage).findByLabelText('协作成员列表');
    expect(within(participants).getByText('企业任务助手')).toBeTruthy();
    expect(within(participants).getByText('长期智能体')).toBeTruthy();
    expect(within(participants).getByText('周鹏')).toBeTruthy();
    expect(within(participants).getByText('群主')).toBeTruthy();
    fireEvent.click(within(participants).getByRole('row', { name: '查看成员 企业任务助手' }));
    const detailDialog = await screen.findByRole('dialog', { name: '成员详情' });
    fireEvent.click(within(detailDialog).getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    expect(screen.queryByRole('region', { name: '协作成员' })).toBeNull();
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    expect(screen.getByRole('region', { name: '协作成员' })).toBeTruthy();
    expect(screen.queryByRole('listbox', { name: '选择智能体' })).toBeNull();
    const unsupportedVoiceButton = screen.getByRole('button', {
      name: '语音输入不可用，查看原因'
    }) as HTMLButtonElement;
    expect(unsupportedVoiceButton.disabled).toBe(false);
    fireEvent.click(unsupportedVoiceButton);
    expect(screen.getByText('语音输入不可用').closest('[role="dialog"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));

    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    expect(screen.getByRole('button', { name: '协作成员' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '更多' })).toBeTruthy();
    expect(screen.getByRole('main', { name: '智能体工作台' }).className).not.toContain(
      'agent-home-page-with-status'
    );
    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    expect(screen.getByRole('region', { name: '协作成员' })).toBeTruthy();
    expect(screen.getByRole('main', { name: '智能体工作台' }).className).toContain(
      'is-members-view'
    );
    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    const transcript = screen.getByRole('log', { name: '协作消息' });
    expect(within(transcript).queryByRole('button', { name: '本轮执行状态' })).toBeNull();
    expect(within(transcript).queryByLabelText('本轮用时')).toBeNull();
    await toggleRunDetails();
    expect(screen.getByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '本轮执行状态' })).toBeNull();
    expect(document.querySelector('.agent-home-run-status-strip')).toBeNull();

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('collaborationId');
    expect(mocks.navigate).toHaveBeenCalledWith('/?cid=3d2f1c4a-8b90-4e11-a222-b333c444d555');
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      message: '整理本周项目进展并生成管理周报',
      runtimeMode: { id: 'mode-adaptive', revision: 'revision-1' },
      failurePolicy: 'replan',
      maxAgents: 8,
      maxParallelism: 3,
      maxReplans: 5,
      permissionMode: 'on_demand',
      modelPreference: 'auto',
      thinkingEffort: 'standard',
      speedPreference: 'balanced'
    });
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('strategy');
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('selectedGrantIds');
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('requireSynthesis');
    expect((await screen.findAllByText(/企业任务助手/)).length).toBeGreaterThanOrEqual(1);
  });

  it.each(['按顺序完成资料整理与复核', '#快速并行 按顺序完成资料整理与复核'])(
    'displays and sends the selected plugin mode with message "%s"',
    async (prompt) => {
      const createMutate = mocks.startRun().mutateAsync;
      renderPage();

      const input = screen.getByRole('textbox', { name: '消息输入' });
      expect(screen.queryByRole('status', { name: '已选执行机制' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
      fireEvent.click(screen.getByRole('menuitem', { name: '执行机制' }));
      fireEvent.click(await screen.findByRole('menuitemradio', { name: /顺序执行/ }));
      const selectedMode = screen.getByRole('status', { name: '已选执行机制' });
      expect(input.parentElement?.contains(selectedMode)).toBe(true);
      expect(selectedMode.textContent).toBe('机制顺序执行');
      expect(screen.queryByRole('menu', { name: '执行机制' })).toBeNull();
      expect((input as HTMLTextAreaElement).value).toBe('');
      fireEvent.change(input, { target: { value: prompt } });
      expect(selectedMode.textContent).toBe('机制顺序执行');
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

      await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
      expect(createMutate.mock.calls[0][0]).toMatchObject({
        message: '按顺序完成资料整理与复核',
        runtimeMode: { id: 'mode-focused', revision: 'revision-1' }
      });
      expect(createMutate.mock.calls[0][0]).not.toHaveProperty('collaborationMode');
      expect(screen.getByRole('status', { name: '已选执行机制' }).textContent).toBe('机制顺序执行');
    }
  );

  it.each(['#专注接力', '#顺序执行'])(
    'previews the same plugin that typed shortcut %s will send',
    async (shortcut) => {
      const createMutate = mocks.startRun().mutateAsync;
      renderPage();
      fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
        target: { value: `${shortcut} 整理会议纪要` }
      });
      expect(screen.getByRole('status', { name: '已选执行机制' }).textContent).toBe('机制顺序执行');
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect(createMutate).toHaveBeenCalledOnce());
      expect(createMutate.mock.calls[0][0]).toMatchObject({
        message: '整理会议纪要',
        userMessage: `${shortcut} 整理会议纪要`,
        runtimeMode: { id: 'mode-focused', revision: 'revision-1' }
      });
    }
  );

  it('transfers multiple human and agent collaborators before adding them together', async () => {
    mocks.users.mockReturnValue({
      data: [
        {
          id: 'user-42',
          email: 'lin@example.com',
          displayName: '林然',
          status: 'active',
          createdAt: '2026-08-01T00:00:00Z',
          updatedAt: '2026-08-01T00:00:00Z'
        }
      ],
      isLoading: false,
      error: null
    });
    mocks.aaasAgents.mockReturnValue({
      data: [
        {
          id: 'agent-42',
          key: 'research-helper',
          name: '调研助手',
          description: '整理资料并形成调研结论',
          status: 'enabled'
        }
      ],
      isLoading: false,
      error: null
    });
    const addCollaborator = vi
      .spyOn(collaborationsApi, 'addCollaborator')
      .mockResolvedValue({} as never);
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '建立协作任务' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '邀请协作者' }).hasAttribute('disabled')).toBe(
        false
      )
    );
    fireEvent.click(screen.getByRole('button', { name: '邀请协作者' }));

    const dialog = screen
      .getAllByRole('dialog')
      .find((candidate) => candidate.classList.contains('agent-home-collaborator-modal'));
    if (!dialog) throw new Error('collaborator dialog not found');
    expect(within(dialog).getByText('调研助手')).toBeTruthy();
    expect(within(dialog).getByText('林然')).toBeTruthy();
    expect(within(dialog).queryByPlaceholderText(/ID/)).toBeNull();
    fireEvent.change(within(dialog).getByPlaceholderText('搜索姓名、邮箱或智能体名称'), {
      target: { value: 'lin@example.com' }
    });
    expect(within(dialog).getByText('林然')).toBeTruthy();
    expect(within(dialog).queryByText('调研助手')).toBeNull();

    fireEvent.click(within(dialog).getByRole('option', { name: /林然/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '添加到协作' }));
    fireEvent.change(within(dialog).getByPlaceholderText('搜索姓名、邮箱或智能体名称'), {
      target: { value: '' }
    });
    fireEvent.click(within(dialog).getByRole('option', { name: /调研助手/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: '添加到协作' }));

    const selectedCollaborators = within(dialog).getByRole('listbox', {
      name: '已选择的协作者'
    });
    expect(within(selectedCollaborators).getByText('林然')).toBeTruthy();
    expect(within(selectedCollaborators).getByText('调研助手')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '添加 2 位协作者' }));

    await waitFor(() => expect(addCollaborator).toHaveBeenCalledTimes(2));
    expect(addCollaborator).toHaveBeenCalledWith({
      collaborationId: collaborationRunView.collaborationId,
      principalType: 'human',
      principalId: 'user-42',
      role: 'contributor',
      scope: 'collaboration'
    });
    expect(addCollaborator).toHaveBeenCalledWith({
      collaborationId: collaborationRunView.collaborationId,
      principalType: 'agent',
      principalId: 'agent-42',
      role: 'contributor',
      scope: 'collaboration'
    });
  });

  it('does not list KeeCo and only offers removal for other people and agents', async () => {
    const query = mocks.collaborators();
    query.data.data.push(
      collaborationMember('human', 'user-lin', '林然'),
      collaborationMember('service', 'service-1', '服务成员')
    );
    const list = await openCollaboratorList();
    expect(within(list).queryByText('KeeCo')).toBeNull();
    expect(within(list).queryByText('主持人')).toBeNull();
    expect(
      within(list).getByRole('row', { name: '查看成员 周鹏' }).getAttribute('data-removable')
    ).toBe('false');
    expect(
      within(list).getByRole('row', { name: '查看成员 服务成员' }).getAttribute('data-removable')
    ).toBe('false');
    expect(
      within(list)
        .getAllByRole('row')
        .filter((row) => row.getAttribute('data-removable') === 'true')
        .map((row) => row.getAttribute('aria-label')?.replace('查看成员 ', ''))
    ).toEqual(['企业任务助手', '林然']);
    fireEvent.click(screen.getByRole('button', { name: '邀请成员' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('KeeCo')).toBeNull();
  });

  it.each([
    { role: 'owner', scope: 'collaboration', agent: true, owner: true },
    { role: 'coordinator', scope: 'collaboration', agent: true, owner: true },
    { role: 'contributor', scope: 'collaboration', agent: true, owner: true },
    { role: 'observer', scope: 'collaboration', agent: true, owner: true },
    { role: 'coordinator', scope: 'task', agent: false, owner: false }
  ] as const)(
    'keeps removal inside the $scope $role management boundary',
    async ({ role, scope, agent, owner }) => {
      const query = mocks.collaborators();
      query.data.data[0] = collaborationMember('human', 'user-zhou', '周鹏', {
        role,
        scope,
        scopeId: scope === 'task' ? 'task-1' : ''
      });
      query.data.data.push(
        collaborationMember('human', 'owner-2', '另一位发起人', { role: 'owner' })
      );
      const list = await openCollaboratorList();
      expect(
        within(list)
          .getByRole('row', { name: '查看成员 企业任务助手' })
          .getAttribute('data-removable')
      ).toBe(agent ? 'true' : 'false');
      expect(
        within(list)
          .getByRole('row', { name: '查看成员 另一位发起人' })
          .getAttribute('data-removable')
      ).toBe(owner ? 'true' : 'false');
    }
  );

  it.each(['human', 'agent'] as const)(
    'removes another %s by identity and refreshes the list without reviving historical participants',
    async (type) => {
      const target =
        type === 'agent'
          ? collaborationMember('agent', 'agent-primary', '企业任务助手')
          : collaborationMember('human', 'user-lin', '林然');
      const query = mocks.collaborators();
      query.data.data = [query.data.data[0], target];
      const removed = { ...target, status: 'removed' as const, leftAt: '2026-08-28T03:00:00Z' };
      const remove = vi.spyOn(collaborationsApi, 'removeCollaborator').mockResolvedValue({
        collaborator: removed,
        event: {
          eventId: 'event-remove',
          collaborationId: target.collaborationId,
          sequence: 5,
          type: 'collaborator.removed',
          actor: { type: 'human', id: 'user-zhou' },
          payload: {},
          occurredAt: removed.leftAt
        }
      });
      query.refetch.mockImplementation(async () => {
        query.data = { data: [query.data.data[0], removed] };
        return { data: query.data };
      });
      const list = await openCollaboratorList();
      fireEvent.click(
        within(list).getByRole('button', { name: `${target.displayName} 的更多操作` })
      );
      fireEvent.click(await screen.findByRole('menuitem', { name: '移除成员' }));
      expect(remove).not.toHaveBeenCalled();
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /^移\s*除$/ }));
      await waitFor(() =>
        expect(remove).toHaveBeenCalledWith({
          collaborationId: target.collaborationId,
          principalType: type,
          principalId: target.principal.id
        })
      );
      await waitFor(() => expect(within(list).queryByText(target.displayName)).toBeNull());
      expect(query.refetch).toHaveBeenCalledTimes(1);
      expect(within(list).queryByText('KeeCo')).toBeNull();
      expect(within(list).getByText('周鹏')).toBeTruthy();
    }
  );

  it.each(['cancel', 'failure'] as const)(
    'keeps the member when removal ends in %s',
    async (outcome) => {
      const remove = vi
        .spyOn(collaborationsApi, 'removeCollaborator')
        .mockRejectedValue(new Error('removal rejected'));
      const query = mocks.collaborators();
      const list = await openCollaboratorList();
      fireEvent.click(within(list).getByRole('button', { name: '企业任务助手 的更多操作' }));
      fireEvent.click(await screen.findByRole('menuitem', { name: '移除成员' }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(
        within(dialog).getByRole('button', {
          name: outcome === 'cancel' ? /^取\s*消$/ : /^移\s*除$/
        })
      );
      if (outcome === 'failure') {
        expect(await screen.findByText('移除协作者结果尚未确认，请刷新成员列表核对')).toBeTruthy();
        expect(remove).toHaveBeenCalledTimes(1);
      } else {
        expect(remove).not.toHaveBeenCalled();
      }
      expect(within(list).getByText('企业任务助手')).toBeTruthy();
      expect(query.refetch).not.toHaveBeenCalled();
    }
  );

  it('allows a removed agent to be selected again without treating it as an existing member', async () => {
    const query = mocks.collaborators();
    query.data.data[1] = {
      ...query.data.data[1],
      status: 'removed',
      leftAt: '2026-08-28T03:00:00Z'
    };
    mocks.aaasAgents.mockReturnValue({
      data: [{ id: 'agent-primary', name: '企业任务助手', status: 'enabled' }],
      isLoading: false
    });
    const list = await openCollaboratorList();
    expect(within(list).queryByText('企业任务助手')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '邀请成员' }));
    const dialog = await screen.findByRole('dialog');
    const candidates = within(dialog).getByRole('listbox', { name: '可添加的协作者' });
    expect(within(candidates).getByText('企业任务助手')).toBeTruthy();
    const existing = within(dialog).getByRole('listbox', { name: '已选择的协作者' });
    expect(within(existing).queryByText('企业任务助手')).toBeNull();
  });

  it('resolves durable agent collaborator ids to readable names', async () => {
    const durableAgentId = '01a00eb4-0804-7238-bba1-333328111111';
    mocks.aaasAgents.mockReturnValue({
      data: [
        {
          id: 'grant-meeting-assistant',
          agentDefinitionId: durableAgentId,
          name: '会议纪要助手',
          subtitle: '整理会议纪要',
          status: 'enabled',
          tenantStatus: 'enabled'
        }
      ],
      isLoading: false,
      error: null
    });
    mocks.collaborators.mockReturnValue({
      data: {
        data: [
          {
            collaborationId: collaborationRunView.collaborationId,
            principal: { type: 'agent', id: durableAgentId },
            displayName: durableAgentId,
            role: 'contributor',
            scope: 'collaboration',
            scopeId: '',
            status: 'active',
            addedBy: { type: 'human', id: 'user-1' },
            reason: '',
            joinedAt: '2026-08-14T01:02:03Z'
          }
        ]
      },
      isLoading: false,
      error: null,
      refetch: vi.fn().mockResolvedValue(undefined)
    });
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        steps: [{ ...collaborationRunView.steps[0]!, agentName: '会议纪要助手' }]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理今天的会议记录' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    fireEvent.click(
      within(await screen.findByRole('banner', { name: '协作页眉' })).getByRole('button', {
        name: '协作成员'
      })
    );
    const participants = await screen.findByLabelText('协作成员列表');
    expect(within(participants).getByText('会议纪要助手')).toBeTruthy();
    expect(within(participants).queryByText(durableAgentId)).toBeNull();
  });

  it('keeps live execution visible without retaining completed planning labels', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        planningOutputDeltas: [
          {
            sequence: 1,
            kind: 'reasoning' as const,
            turn: 1,
            text: '先核对计划，再交给执行智能体。',
            createdAt: '2026-08-14T01:02:03Z'
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '批准后继续执行' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    expect(screen.queryByLabelText('主持人消息')).toBeNull();
    expect(screen.queryByText('规划思路')).toBeNull();
    expect(screen.queryByText('已记录')).toBeNull();
    expect(within(conversation).queryByLabelText('智能体回复')).toBeNull();
    expect(within(conversation).queryByText('企业任务助手正在执行步骤…')).toBeNull();
  });

  it('keeps pre-admission progress quiet and opens recorded run details after admission', async () => {
    let resolveAdmission: ((conversation: CollaborationRunView) => void) | undefined;
    const createMutate = vi.fn(
      () =>
        new Promise<CollaborationRunView>((resolve) => {
          resolveAdmission = resolve;
        })
    );
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理一份行动计划' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    const stream = mocks.createOptions.mock.calls.at(-1)?.[1] as {
      onRun?: (conversation: CollaborationRunView) => void;
      onProgress?: (progress: {
        sequence: number;
        phase: 'analyzing' | 'planned' | 'responding';
        message: string;
        steps?: number;
      }) => void;
    };
    act(() => {
      stream.onProgress?.({
        sequence: 1,
        phase: 'analyzing',
        message: '正在理解你的需求…'
      });
    });
    const conversation = screen.getByRole('log', { name: '协作消息' });
    expect(within(conversation).queryByText('正在理解你的需求…')).toBeNull();
    expect(screen.getByRole('complementary', { name: '协作详情区' })).toBeTruthy();
    expect(within(conversation).getByText('正在准备回复…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '本轮执行状态' })).toBeNull();
    act(() => {
      stream.onProgress?.({
        sequence: 2,
        phase: 'planned',
        message: '执行计划已建立',
        steps: 2
      });
    });
    expect(within(conversation).queryByText('执行计划已建立')).toBeNull();
    act(() => {
      stream.onProgress?.({
        sequence: 3,
        phase: 'responding',
        message: '执行计划已建立，正在生成回复'
      });
    });

    act(() => {
      stream.onRun?.({ ...collaborationRunView, status: 'queued' });
    });
    expect(within(conversation).queryByText('企业任务助手正在执行步骤…')).toBeNull();
    expect(within(conversation).queryByText('执行计划已建立')).toBeNull();

    await act(async () => {
      resolveAdmission?.({ ...collaborationRunView, status: 'queued' });
      await Promise.resolve();
    });
    await toggleRunDetails();
    expect(screen.getByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '执行结构' })).toBeNull();
    expect(within(conversation).queryByRole('list', { name: '执行阶段' })).toBeNull();
  });

  it('keeps receiving planning progress from the durable subscription after admission', async () => {
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '持续展示规划过程' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const admissionStream = mocks.createOptions.mock.calls.at(-1)?.[1] as {
      onRun?: (run: CollaborationRunView) => void;
    };
    act(() => admissionStream.onRun?.(collaborationRunView));

    await waitFor(() => expect(mocks.conversationStream).toHaveBeenCalled());
    const durableStream = mocks.conversationStream.mock.calls.at(-1)?.[0] as {
      onProgress?: (progress: {
        sequence: number;
        runId?: string;
        phase: 'analyzing';
        message: string;
      }) => void;
    };
    act(() =>
      durableStream.onProgress?.({
        sequence: 21,
        runId: collaborationRunView.runId,
        phase: 'analyzing',
        message: '规划模型正在分析约束…'
      })
    );

    await toggleRunDetails();
    expect(
      within(screen.getByRole('log', { name: '协作消息' })).queryByRole('listitem', {
        name: /规划模型正在分析约束/
      })
    ).toBeNull();
    expect(screen.queryByText('规划模型正在分析约束…')).toBeNull();
  });

  it('shows a planner direct reply and still opens the side rail', async () => {
    const directTask: CollaborationRunView = {
      ...collaborationRunView,
      runId: 'run-direct',
      goal: {
        id: 'goal-direct',
        title: '回应问候',
        outcome: '直接回应用户',
        successCriteria: ['自然回答']
      },
      status: 'succeeded',
      presentation: succeededPresentation,
      strategy: 'direct',
      usage: {
        tokens: 321,
        costMicros: 0,
        maxTokens: 20_000,
        maxCostMicros: 0,
        handoffs: 0,
        replans: 0
      },
      steps: [],
      result: { answer: '你好！有什么可以帮你？' },
      collaborationId: 'collaboration-direct'
    };
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(directTask),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.conversation.mockReturnValue({ data: directTask, error: null });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '你好' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    expect(await screen.findByText('你好！有什么可以帮你？')).toBeTruthy();
    const reply = screen.getByLabelText('协作回复');
    expect(within(reply).getByRole('group', { name: '任务结果' }).textContent).toContain(
      '你好！有什么可以帮你？'
    );
    expect(within(reply).queryByRole('group', { name: /过程/ })).toBeNull();
    expect(reply.querySelector('.collaboration-author-avatar')).toBeNull();
    expect(reply.querySelector('img[src="/keeco.png"]')).toBeNull();
    const rail = screen.getByRole('complementary', { name: '协作详情区' });
    expect(rail).toBeTruthy();
    expect(within(rail).queryByLabelText('本次使用的能力')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '上下文用量' }));
    const usage = screen.getByLabelText('执行与协作用量');
    expect(within(usage).getByText('321')).toBeTruthy();
    expect(within(usage).getByText('未计费')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '上下文用量' }));
    expect(screen.getByRole('button', { name: '协作成员' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '更多' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '更多' })).toBeTruthy();
    expect(screen.getByRole('main', { name: '智能体工作台' }).className).toContain(
      'agent-home-page-with-status'
    );
  });

  it('offers read recovery without resubmitting work or losing the composer draft', async () => {
    const refetchRun = vi.fn().mockResolvedValue({});
    const refetchHistory = vi.fn().mockResolvedValue({});
    mocks.conversation.mockReturnValue({
      data: collaborationRunView,
      error: new Error('read failed'),
      refetch: refetchRun
    });
    mocks.collaboration.mockReturnValue({
      data: undefined,
      error: new Error('read failed'),
      refetch: refetchHistory
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '准备团队周报' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '重新读取协作' });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请保留我正在补充的风险说明' }
    });
    fireEvent.click(screen.getByRole('button', { name: '重新读取协作' }));
    expect(refetchRun).toHaveBeenCalledTimes(1);
    expect(refetchHistory).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      '请保留我正在补充的风险说明'
    );
    expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1);
    expect(mocks.appendInput().mutateAsync).not.toHaveBeenCalled();
  });

  it('does not treat a run liveness error as a collaboration content read failure', async () => {
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: collaborationRunView.runId,
            title: '梳理文献形成研究综述',
            goal: collaborationRunView.goal,
            status: collaborationRunView.status,
            collaborationId: collaborationRunView.collaborationId,
            createdAt: collaborationRunView.createdAt,
            updatedAt: collaborationRunView.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({
      data: collaborationRunView,
      error: new Error('run poll failed'),
      refetch: vi.fn().mockResolvedValue({})
    });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: collaborationRunView.collaborationId,
        runs: [{ ...collaborationRunView, message: '梳理文献形成研究综述' }]
      },
      error: null,
      refetch: vi.fn().mockResolvedValue({})
    });
    renderPage(`/?cid=${collaborationRunView.collaborationId}`);
    expect(await screen.findByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重新读取协作' })).toBeNull();
    expect(screen.queryByText(/协作记录没有读完整|协作内容读取失败/)).toBeNull();
  });

  it('keeps admission failure copy and retry controls out of the conversation transcript', async () => {
    const createMutate = vi.fn().mockRejectedValue(new Error('database unavailable'));
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: { code: 'server_error', body: { code: 'collaboration_runtime_unavailable' } },
      reset: vi.fn()
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理一份项目说明' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledOnce());
    expect(within(screen.getByRole('log', { name: '协作消息' })).queryByRole('alert')).toBeNull();
    expect(screen.queryByText('本轮执行暂时无法开始，请重试')).toBeNull();
    expect(screen.queryByRole('button', { name: '重试本轮' })).toBeNull();
    expect(screen.getAllByText('整理一份项目说明').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByRole('region', { name: '智能体交棒流程' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '执行者' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '结果' })).toBeNull();
    expect(screen.queryByText('正在处理本轮执行')).toBeNull();
    expect(screen.queryByText('暂时无法继续处理，请稍后重试')).toBeNull();

    expect(createMutate).toHaveBeenCalledTimes(1);
  });

  it('stops streaming without projecting the backend failure as an AgentMessage', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'failed',
        presentation: {
          ...failedPresentation,
          allowedActions: [...failedPresentation.allowedActions]
        },
        failure: {
          code: 'planning_failed',
          stage: 'planning',
          message: '无法完成本轮执行规划，请稍后重试',
          retryable: true,
          attempt: 3,
          maxAttempts: 3,
          occurredAt: '2026-08-19T10:00:00Z'
        },
        steps: []
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '触发后端失败' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    const trace = await screen.findByRole('complementary', { name: '协作详情区' });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain(
      '无法完成本轮执行规划，请稍后重试'
    );
    expect(screen.queryByRole('button', { name: '重试本轮' })).toBeNull();
    expect(within(trace).queryByText('已规划执行')).toBeNull();
    expect(within(trace).queryByText('0 个执行步骤')).toBeNull();
    expect(within(trace).queryByText('尚未确定执行智能体')).toBeNull();
    await toggleRunDetails();
    expect(screen.queryByRole('list', { name: '执行阶段' })).toBeNull();
    expect(screen.queryByText('规划失败')).toBeNull();
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain(
      '无法完成本轮执行规划，请稍后重试'
    );
  });

  it('does not crash when a legacy run has null allowed actions', async () => {
    const legacyFailure = {
      ...collaborationRunView,
      status: 'failed',
      presentation: {
        ...failedPresentation,
        allowedActions: null
      },
      failure: {
        code: 'planning_failed',
        stage: 'planning',
        message: '旧协作规划失败',
        retryable: false,
        occurredAt: '2026-08-19T10:00:00Z'
      },
      steps: []
    } as unknown as CollaborationRunView;
    mocks.conversation.mockReturnValue({ data: legacyFailure, error: null });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '打开旧协作' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await screen.findByLabelText('执行遇到问题');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain('旧协作规划失败');
    expect(screen.queryByRole('button', { name: '重试本轮' })).toBeNull();
  });

  it('keeps a failed agent run free of host failure copy and retry controls', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'failed',
        result: undefined,
        presentation: { ...failedPresentation, allowedActions: ['retry'] },
        failure: {
          code: 'execution_failed',
          stage: 'execution',
          message: '智能体执行失败，请稍后重试',
          retryable: true,
          occurredAt: '2026-08-28T03:39:00Z'
        },
        steps: [
          {
            id: 'search',
            role: 'delegate',
            status: 'failed',
            agentName: '联网检索助手',
            attempt: 1,
            dependsOn: []
          }
        ]
      },
      error: null
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '查询论文' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    expect(screen.queryByRole('region', { name: '主持人总结' })).toBeNull();
    expect(within(conversation).queryByRole('region', { name: '智能体回复' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText('执行遇到问题').textContent).toContain(
      '智能体执行失败，请稍后重试'
    );
    expect(screen.queryByRole('button', { name: '重试本轮' })).toBeNull();
  });

  it('resumes an interrupted run only when the server allows resume', async () => {
    const resumeMutate = mocks.resumeConversation().mutateAsync;
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'interrupted',
        steps: [],
        presentation: {
          ...failedPresentation,
          label: '本轮已中断',
          tone: 'attention',
          allowedActions: ['resume']
        }
      },
      error: null
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '恢复刚才的协作' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    expect(screen.queryByRole('button', { name: '重试本轮' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: '恢复执行' }));
    await waitFor(() =>
      expect(resumeMutate).toHaveBeenCalledWith({
        collaborationId: collaborationRunView.collaborationId,
        runId: collaborationRunView.runId
      })
    );
  });

  it('preserves the draft without opening plugin settings when plugin admission fails', async () => {
    const createMutate = vi.fn().mockRejectedValue({ code: 'plugin_assembly_invalid' });
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '根据附件写本周周报' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(createMutate).toHaveBeenCalledOnce());
    expect(await screen.findByText('本次发送结果尚未确认，输入和附件已保留。')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      '根据附件写本周周报'
    );
    expect(screen.queryByText('插件目录暂时无法读取，输入和附件已保留。')).toBeNull();
  });

  it('keeps runtime preparation failure copy out of the conversation transcript', async () => {
    const createMutate = vi.fn().mockRejectedValue(new Error('runtime preparation failed'));
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: { code: 'server_error', body: { code: 'collaboration_run_preparation_failed' } },
      reset: vi.fn()
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理一份行动计划' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledOnce());
    expect(within(screen.getByRole('log', { name: '协作消息' })).queryByRole('alert')).toBeNull();
    expect(screen.queryByText('智能体运行环境准备失败，请稍后重试')).toBeNull();
    expect(screen.queryByRole('button', { name: '重试本轮' })).toBeNull();
  });

  it('refreshes the runtime mode directory and keeps the draft when its selection is unavailable during admission', async () => {
    const createMutate = vi.fn().mockRejectedValue({ code: 'runtime_mode_unavailable' });
    mocks.startRun.mockReturnValue({
      mutateAsync: createMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '保留这份模式草稿' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.runtimeModeRefetch).toHaveBeenCalledOnce());
    expect(createMutate).toHaveBeenCalledOnce();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      '保留这份模式草稿'
    );
    expect(await screen.findByText('本次发送结果尚未确认，输入和附件已保留。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '执行机制' }));
    expect(screen.getByRole('menuitemradio', { name: /ReAct/ }).getAttribute('aria-checked')).toBe(
      'true'
    );
  });

  it('shows safe live progress without exposing internal model output', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        planRevision: 2,
        usage: {
          ...collaborationRunView.usage,
          replans: 1
        },
        steps: [
          {
            id: 'step-research',
            role: 'delegate',
            status: 'succeeded',
            agentName: '调研智能体',
            attempt: 1,
            dependsOn: [],
            output: { answer: '客户集中反馈交付时间不明确。' }
          },
          {
            id: 'step-review',
            role: 'review',
            status: 'running',
            agentName: '审阅智能体',
            attempt: 1,
            dependsOn: ['step-research'],
            agentLoop: {
              status: 'running',
              turns: [
                {
                  number: 1,
                  steps: [
                    {
                      kind: 'analysis',
                      status: 'running',
                      output: '模型原文：需要先核对反馈样本。'
                    }
                  ]
                }
              ]
            }
          },
          {
            id: 'step-synthesis',
            role: 'synthesize',
            status: 'pending',
            agentName: '汇总智能体',
            attempt: 0,
            dependsOn: ['step-review']
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '分析客户反馈并输出行动项' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    const main = screen.getByRole('main', { name: '智能体工作台' });
    expect(main.textContent).not.toMatch(
      /RuntimeRevision|Harness|可观测|内部策略|发布版本|Gateway|协议/
    );

    // The body shows only compact live status; the process group lives in
    // the trace surface now.
    expect(within(conversation).queryByRole('group', { name: '任务执行过程' })).toBeNull();
    await toggleRunDetails();
    expect(within(conversation).getByText('审阅智能体正在处理')).toBeTruthy();
    expect(screen.queryByRole('list', { name: '执行阶段' })).toBeNull();
    expect(screen.queryByText('第 2 版计划')).toBeNull();
    expect(screen.queryByText('已重新规划 1 次')).toBeNull();
    expect(within(conversation).queryByText(/协作分工/)).toBeNull();
    expect(within(conversation).queryByText('执行 · 独立任务')).toBeNull();
    expect(within(conversation).queryByText('复核 · 接续 调研智能体')).toBeNull();
    expect(within(conversation).queryByText('汇总 · 接续 审阅智能体')).toBeNull();
    expect(within(conversation).queryByText(/规划思路|执行思路/)).toBeNull();
    expect(within(conversation).getByText('审阅智能体正在处理')).toBeTruthy();
    expect(screen.queryByLabelText('调研智能体 轨迹')).toBeNull();
    // A completed child's output stays unpublished until the run settles.
    expect(within(conversation).queryByText('客户集中反馈交付时间不明确。')).toBeNull();
    expect(within(conversation).queryByRole('group', { name: '调用 调研智能体' })).toBeNull();
    expect(within(conversation).queryByText('模型原文：需要先核对反馈样本。')).toBeNull();
    expect(screen.queryByRole('region', { name: '智能体交棒流程' })).toBeNull();
    expect(main.textContent).not.toMatch(/调度|触发|唤醒/);
  });

  it('keeps compacted earlier activities out of the transcript and run trace', async () => {
    const conversationWithHistory: CollaborationRunView = {
      ...collaborationRunView,
      activityWindow: {
        epoch: 2,
        retained: 1,
        hasEarlier: true,
        historyCursor: 'activity-current'
      },
      steps: [
        {
          ...collaborationRunView.steps[0],
          agentLoop: {
            status: 'running',
            turns: [
              {
                number: 1,
                steps: [
                  {
                    activityId: 'activity-current',
                    revision: 1,
                    sequence: 1,
                    kind: 'tool',
                    status: 'running',
                    subject: 'web-search',
                    operation: 'query',
                    startedAt: '2026-08-21T15:30:00Z'
                  }
                ]
              }
            ]
          }
        }
      ]
    };
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue(conversationWithHistory),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.conversation.mockReturnValue({ data: conversationWithHistory, error: null });
    const activities = vi.spyOn(collaborationRunsApi, 'activities').mockResolvedValue({
      activities: [
        {
          eventSequence: 41,
          epoch: 1,
          stepId: 'step-01',
          turn: 1,
          sequence: 1,
          activity: {
            activityId: 'activity-older',
            revision: 3,
            sequence: 1,
            kind: 'skill',
            status: 'succeeded',
            subject: 'meeting-notes',
            operation: 'summarize',
            startedAt: '2026-08-21T15:20:00Z',
            completedAt: '2026-08-21T15:20:01Z'
          },
          occurredAt: '2026-08-21T15:20:01Z'
        }
      ],
      nextBefore: 41,
      hasMore: false
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理会议纪要并补充背景资料' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    await screen.findByRole('complementary', { name: '协作详情区' });
    await toggleRunDetails();
    const trace = screen.getByRole('log', { name: '协作消息' });
    expect(within(trace).getByText('web-search')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '查看更早记录' })).toBeNull();
    expect(activities).not.toHaveBeenCalled();
    expect(
      within(screen.getByRole('log', { name: '协作消息' })).queryByText(
        'meeting-notes · summarize · 1.0s'
      )
    ).toBeNull();
  });

  it('opens the exact live or historical workflow inline and closes it independently', async () => {
    const workflowRun = (
      runId: string,
      executionId: string,
      historical: boolean
    ): CollaborationRunView => ({
      ...collaborationRunView,
      runId,
      status: historical ? 'succeeded' : 'running',
      presentation: historical
        ? succeededPresentation
        : { ...activePresentation, allowedActions: [...activePresentation.allowedActions] },
      steps: [
        {
          ...collaborationRunView.steps[0],
          status: historical ? 'succeeded' : 'running',
          agentLoop: {
            status: historical ? 'succeeded' : 'running',
            turns: [
              {
                number: 1,
                steps: [
                  {
                    activityId: `${runId}-workflow`,
                    kind: 'workflow',
                    status: historical ? 'succeeded' : 'running',
                    subject: '简历建档',
                    workflowExecutionId: executionId,
                    workflowExecutionStatus: historical ? 'succeeded' : 'running'
                  }
                ]
              }
            ]
          }
        }
      ]
    });
    const current = workflowRun('run-current', 'exec-current', false);
    const previous = workflowRun('run-previous', 'exec-previous', true);
    mocks.conversation.mockReturnValue({ data: current, error: null });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: current.runId,
            collaborationId: current.collaborationId,
            title: '简历初筛协作',
            goal: current.goal,
            status: current.status,
            createdAt: current.createdAt,
            updatedAt: current.updatedAt
          }
        ]
      },
      isLoading: false
    });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: current.collaborationId,
        runs: [{ ...previous, message: '上一份简历' }]
      }
    });
    mocks.runtimeObservation.mockImplementation((id: string) => ({
      data: {
        execution: { id, status: id === 'exec-previous' ? 'succeeded' : 'running' },
        nodeRuns: [
          {
            id: `${id}-node`,
            nodeId: 'parse',
            displayName: id === 'exec-previous' ? '历史解析记录' : '当前解析记录',
            nodeKind: 'DocumentOperation',
            pathId: 'root',
            status: 'succeeded',
            attemptNumber: 1,
            version: 1
          }
        ]
      },
      isError: false
    }));
    renderPage(`/?cid=${current.collaborationId}`);

    // The body shows a compact status entry; the workflow button lives inside
    // the on-demand run-trace panel.
    expect(await screen.findByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(screen.queryByRole('complementary', { name: /执行轨迹/ })).toBeNull();
  });

  it('expands the workflow node flow for a running workflow activity', async () => {
    mocks.runtimeObservation.mockReturnValue({
      data: {
        execution: { id: 'wf-exec-1', status: 'running' },
        nodeRuns: [
          {
            id: 'nr-start',
            nodeId: 'start',
            displayName: '开始',
            nodeKind: 'Start',
            pathId: 'p1',
            status: 'succeeded',
            attemptNumber: 1,
            startedAt: '2026-08-17T03:00:00Z',
            completedAt: '2026-08-17T03:00:01Z',
            version: 1
          },
          {
            id: 'nr-model',
            nodeId: 'model-1',
            displayName: '生成风险摘要',
            nodeKind: 'ModelCall',
            pathId: 'p1',
            status: 'running',
            attemptNumber: 1,
            startedAt: '2026-08-17T03:00:01Z',
            version: 1
          },
          {
            id: 'nr-reply',
            nodeId: 'reply-1',
            nodeKind: 'MessageReply',
            pathId: 'p1',
            status: 'failed',
            attemptNumber: 1,
            failureCode: 'provider_error',
            startedAt: '2026-08-17T03:00:05Z',
            completedAt: '2026-08-17T03:00:06Z',
            version: 1
          }
        ]
      },
      isError: false
    });
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        steps: [
          {
            id: 'step-flow',
            role: 'delegate',
            status: 'running',
            agentName: '流程智能体',
            attempt: 1,
            dependsOn: [],
            agentLoop: {
              status: 'running',
              turns: [
                {
                  number: 1,
                  steps: [
                    {
                      kind: 'workflow',
                      status: 'running',
                      subject: 'workflow-1',
                      workflowExecutionId: 'wf-exec-1',
                      workflowExecutionStatus: 'running'
                    }
                  ]
                }
              ]
            }
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '处理客户反馈并生成回复' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    await screen.findByRole('complementary', { name: '协作详情区' });
    await toggleRunDetails();
    expect(await screen.findByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(screen.queryByRole('complementary', { name: /执行轨迹/ })).toBeNull();
  });

  it('keeps the workflow node flow readable while observation is unavailable', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        steps: [
          {
            id: 'step-flow',
            role: 'delegate',
            status: 'running',
            agentName: '流程智能体',
            attempt: 1,
            dependsOn: [],
            agentLoop: {
              status: 'running',
              turns: [
                {
                  number: 1,
                  steps: [
                    {
                      kind: 'workflow',
                      status: 'running',
                      subject: 'workflow-1',
                      workflowExecutionId: 'wf-exec-1'
                    }
                  ]
                }
              ]
            }
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '处理客户反馈并生成回复' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    await screen.findByRole('complementary', { name: '协作详情区' });
    await toggleRunDetails();
    expect(await screen.findByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /轨迹/ })).toBeNull();
    expect(screen.queryByRole('complementary', { name: /执行轨迹/ })).toBeNull();
  });

  it('keeps a visible conversational update while an admitted step is waiting', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'queued',
        presentation: {
          ...queuedPresentation,
          allowedActions: [...queuedPresentation.allowedActions]
        },
        steps: [
          {
            ...collaborationRunView.steps[0],
            status: 'pending'
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理周报' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    expect(within(conversation).queryByText('执行计划已建立，等待智能体开始…')).toBeNull();
    expect(within(conversation).queryByRole('region', { name: '智能体回复' })).toBeNull();
    await toggleRunDetails();
    expect(screen.getByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '本轮执行状态' })).toBeNull();
    expect(screen.queryByText('等待执行')).toBeNull();
  });

  it('surfaces task, agent, call and collaboration usage alongside the collaboration flow', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'succeeded',
        presentation: succeededPresentation,
        usage: {
          tokens: 8600,
          promptTokens: 7000,
          completionTokens: 1600,
          cacheHitTokens: 2400,
          costMicros: 9500,
          maxTokens: 20000,
          maxCostMicros: 0,
          handoffs: 1,
          replans: 0
        },
        permissionMode: 'on_demand',
        result: { answer: '客户反馈行动项已整理完成。' },
        steps: [
          {
            id: 'step-research',
            role: 'delegate',
            status: 'succeeded',
            agentName: '调研智能体',
            attempt: 1,
            dependsOn: [],
            completeness: 'degraded',
            usage: { tokens: 8600, costMicros: 9500 },
            agentLoop: {
              status: 'succeeded',
              turns: [
                {
                  number: 1,
                  steps: [
                    {
                      kind: 'analysis',
                      status: 'succeeded',
                      output: '模型原文：已完成核对。',
                      usage: { promptTokens: 700, completionTokens: 500, costMicros: 9500 }
                    },
                    {
                      kind: 'plugin',
                      status: 'succeeded',
                      subject: 'project-memory-binding',
                      operation: 'commit',
                      title: '更新记忆'
                    },
                    {
                      kind: 'plugin',
                      status: 'succeeded',
                      subject: 'meeting-summary-skill',
                      operation: 'run',
                      title: '使用技能'
                    },
                    {
                      kind: 'plugin',
                      status: 'succeeded',
                      subject: 'feishu-plugin',
                      operation: 'read_minutes',
                      title: '调用插件'
                    }
                  ]
                }
              ]
            }
          }
        ]
      },
      error: null
    });
    mocks.collaborationUsage.mockReturnValue({
      data: {
        collaborationId: 'collaboration-1',
        tokens: 17200,
        promptTokens: 14000,
        completionTokens: 3200,
        cacheHitTokens: 4800,
        costMicros: 19000,
        runsCount: 2
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '分析客户反馈并输出行动项' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    await waitFor(() =>
      expect(within(conversation).getByText('客户反馈行动项已整理完成。')).toBeTruthy()
    );
    expect(conversation.textContent).not.toMatch(/tokens|降级输出|模型原文/);

    await toggleRunDetails();
    const trace = screen.getByRole('log', { name: '协作消息' });
    expect(within(trace).getByText('project-memory-binding')).toBeTruthy();
    expect(within(trace).getByText('meeting-summary-skill')).toBeTruthy();
    expect(within(trace).getByText('feishu-plugin')).toBeTruthy();
    expect(screen.queryByRole('list', { name: '执行阶段' })).toBeNull();

    expect(within(conversation).queryByLabelText('本次使用的能力')).toBeNull();
    openCollaborationMenu('用量与成本');
    expect(screen.getByLabelText('协作用量详情').textContent).toContain('17,200');
    fireEvent.click(screen.getByRole('button', { name: '关闭用量与成本' }));
    fireEvent.click(screen.getByRole('button', { name: '上下文用量' }));
    const usageSection = screen.getByLabelText('执行与协作用量');
    expect(within(usageSection).getByText('本轮总 Token')).toBeTruthy();
    expect(within(usageSection).getByText('8,600')).toBeTruthy();
    expect(within(usageSection).getByText('输入 Token')).toBeTruthy();
    expect(within(usageSection).getByText('7,000')).toBeTruthy();
    expect(within(usageSection).getByText('输出 Token')).toBeTruthy();
    expect(within(usageSection).getByText('1,600')).toBeTruthy();
    expect(within(usageSection).getByText('缓存命中 Token')).toBeTruthy();
    expect(within(usageSection).getByText('2,400')).toBeTruthy();
    expect(within(usageSection).getByText('本轮计费')).toBeTruthy();
    expect(within(usageSection).getByText('9,500 微单位')).toBeTruthy();
    expect(within(usageSection).getByText('智能体交接')).toBeTruthy();
    expect(usageSection.textContent).not.toContain('/ 20.0k');
    expect(within(usageSection).getByText('协作累计总 Token')).toBeTruthy();
    expect(within(usageSection).getByText('17,200')).toBeTruthy();
    expect(within(usageSection).getByText('累计输入 Token')).toBeTruthy();
    expect(within(usageSection).getByText('14,000')).toBeTruthy();
    expect(within(usageSection).getByText('累计输出 Token')).toBeTruthy();
    expect(within(usageSection).getByText('3,200')).toBeTruthy();
    expect(within(usageSection).getByText('累计缓存命中 Token')).toBeTruthy();
    expect(within(usageSection).getByText('4,800')).toBeTruthy();
    expect(within(usageSection).getByText('19,000 微单位')).toBeTruthy();
    expect(within(usageSection).getByText('2 轮')).toBeTruthy();

    expect(within(conversation).queryByText('操作确认')).toBeNull();
    expect(screen.getByRole('button', { name: '选择执行权限' }).textContent).toContain('帮我批准');
  });

  it('keeps automatic routing when only one market agent is currently available', async () => {
    const createMutate = mocks.startRun().mutateAsync;
    mocks.grants.mockReturnValue({ data: [fallbackGrant], isLoading: false });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理本周项目进展' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({ message: '整理本周项目进展' });
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('selectedGrantIds');
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('agentId');
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('strategy');
  });

  it('does not truncate early execution activities from the live trace', async () => {
    const allActivities: CollaborationRunView = {
      ...collaborationRunView,
      steps: [
        {
          ...collaborationRunView.steps[0]!,
          agentLoop: {
            status: 'running',
            turns: [
              {
                number: 1,
                steps: Array.from({ length: 12 }, (_, index) => ({
                  activityId: `activity-${index + 1}`,
                  kind: 'tool' as const,
                  status: index === 11 ? ('running' as const) : ('succeeded' as const),
                  sequence: index + 1,
                  subject: `process-tool-${index + 1}`,
                  operation: 'execute'
                }))
              }
            ]
          }
        }
      ]
    };
    mocks.conversation.mockReturnValue({ data: allActivities, error: null });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '验证完整过程' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    await screen.findByRole('complementary', { name: '协作详情区' });
    await toggleRunDetails();
    expect(screen.getByText('process-tool-1')).toBeTruthy();
    expect(screen.getByText('process-tool-12')).toBeTruthy();
  });

  it('always leaves participant selection to the planning model', async () => {
    const createMutate = mocks.startRun().mutateAsync;
    mocks.grants.mockReturnValue({ data: [primaryGrant, fallbackGrant], isLoading: false });
    renderPage();

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '第一轮执行' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('selectedGrantIds');
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('strategy');
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      maxAgents: 8
    });
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('requireSynthesis');

    fireEvent.click(screen.getByRole('button', { name: '发起协作' }));
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '第二轮执行' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(2));
    expect(createMutate.mock.calls[1][0]).not.toHaveProperty('selectedGrantIds');
    expect(createMutate.mock.calls[1][0]).not.toHaveProperty('strategy');
    expect(createMutate.mock.calls[1][0]).not.toHaveProperty('requireSynthesis');
  });

  it('streams provider reasoning and auditable execution activity separately', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        steps: [
          {
            ...collaborationRunView.steps[0],
            agentLoop: {
              status: 'running',
              turns: [
                {
                  number: 1,
                  steps: [{ kind: 'analysis', status: 'running' }]
                }
              ]
            },
            outputDeltas: [
              {
                sequence: 41,
                kind: 'reasoning',
                turn: 1,
                text: '先识别请求，再组织结构。',
                createdAt: '2026-08-14T01:02:04Z'
              },
              {
                sequence: 42,
                kind: 'answer',
                turn: 1,
                text: '正在生成流式回答。',
                createdAt: '2026-08-14T01:02:05Z'
              }
            ]
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请流式回答' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    expect(conversation.querySelector('details.agent-home-reasoning')).toBeNull();
    // Recorded reasoning and published prose stream into the same conversation.
    expect(within(conversation).getByText('先识别请求，再组织结构。')).toBeTruthy();
    await waitFor(() => expect(within(conversation).getByText('正在生成流式回答。')).toBeTruthy());
    expect(within(conversation).queryByLabelText('reasoning-content')).toBeNull();
    expect(conversation.querySelector('.agent-home-assistant-reply')).toBeTruthy();
  });

  it('renders streamed rich answers through the shared message content renderer', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        steps: [
          {
            ...collaborationRunView.steps[0],
            outputDeltas: [
              {
                sequence: 51,
                kind: 'answer',
                turn: 1,
                text: '## 结论\n\n[查看资料](https://example.com/docs)\n\n```ts\nconst ready = true;\n```',
                createdAt: '2026-08-14T01:02:05Z'
              }
            ]
          }
        ]
      },
      error: null
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请返回富文本' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const conversation = await screen.findByRole('log', { name: '协作消息' });
    expect(await within(conversation).findByRole('heading', { name: '结论' })).toBeTruthy();
    expect(
      (await within(conversation).findByRole('link', { name: /查看资料/ })).getAttribute('target')
    ).toBe('_blank');
    expect(
      await within(conversation).findByRole('region', { name: 'TypeScript 代码片段' })
    ).toBeTruthy();
  });

  it('renders planning reasoning while planning without exposing the delegation envelope', async () => {
    mocks.collaborationChannelStatus.mockReturnValue('reconnecting');
    let resolveCreate: ((conversation: typeof collaborationRunView) => void) | undefined;
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn(
        () =>
          new Promise<typeof collaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      ),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    mocks.conversation.mockReturnValue({ data: undefined, error: null });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请整理工作' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    const conversation = await screen.findByRole('log', { name: '协作消息' });
    const stream = mocks.createOptions.mock.calls[0]?.[1] as {
      onRun?: (conversation: typeof collaborationRunView) => void;
    };
    const firstPlanningSnapshot = {
      ...collaborationRunView,
      status: 'planning' as const,
      steps: [],
      planningOutputDeltas: [
        {
          sequence: 1,
          kind: 'reasoning' as const,
          turn: 1,
          text: '思考过程：先识别交付目标，再形成执行计划。',
          createdAt: '2026-08-19T01:02:03Z'
        }
      ]
    };
    act(() => {
      stream.onRun?.(firstPlanningSnapshot);
    });
    const messageSurface = within(conversation).getByLabelText('协作回复');
    openCollaborationMenu('运行记录');
    const traceSurface = screen.getByRole('complementary', { name: '协作详情区' });
    expect(messageSurface.getAttribute('data-surface')).toBe('message');
    expect(within(traceSurface).getByLabelText('协作概览')).toBeTruthy();
    expect(messageSurface.querySelector('details.agent-home-reasoning')).toBeNull();
    expect(within(messageSurface).queryByText('规划思路')).toBeNull();
    // Planning reasoning gives immediate feedback in the conversation.
    expect(
      within(messageSurface).getByText('思考过程：先识别交付目标，再形成执行计划。')
    ).toBeTruthy();
    expect(within(messageSurface).queryByText('实时更新')).toBeNull();
    expect(within(conversation).queryByText('实时连接中断，正在从后端恢复状态…')).toBeNull();

    const completedPlanningSnapshot = {
      ...firstPlanningSnapshot,
      status: 'queued' as const,
      presentation: {
        ...queuedPresentation,
        allowedActions: [...queuedPresentation.allowedActions]
      },
      planningOutputDeltas: [
        ...firstPlanningSnapshot.planningOutputDeltas,
        {
          sequence: 2,
          kind: 'reasoning' as const,
          turn: 1,
          text: '随后安排可并行的执行步骤。',
          createdAt: '2026-08-19T01:02:04Z'
        },
        {
          sequence: 3,
          kind: 'answer' as const,
          turn: 1,
          text: '{"selectedGrantIds":["grant-internal"]}',
          createdAt: '2026-08-19T01:02:05Z'
        }
      ]
    };
    act(() => {
      stream.onRun?.(completedPlanningSnapshot);
    });
    await waitFor(() =>
      expect(within(conversation).queryByRole('region', { name: '主持人消息' })).toBeNull()
    );
    expect(within(conversation).queryByLabelText('reasoning-content')).toBeNull();
    expect(within(conversation).getByRole('region', { name: '思考过程内容' }).textContent).toMatch(
      /先识别交付目标.*随后安排可并行/
    );
    expect(within(messageSurface).queryByText('规划思路')).toBeNull();
    expect(within(messageSurface).queryByText('已记录')).toBeNull();
    expect(within(conversation).queryByText(/grant-internal/)).toBeNull();

    await act(async () => {
      resolveCreate?.(completedPlanningSnapshot);
      await Promise.resolve();
    });
  });

  it('activates durable observation and REST recovery as soon as admission returns an id', async () => {
    let resolveCreate: ((conversation: CollaborationRunView) => void) | undefined;
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn(
        () =>
          new Promise<CollaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      ),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请审阅材料' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalled());
    const stream = mocks.createOptions.mock.calls[0]?.[1] as {
      onRun?: (conversation: CollaborationRunView) => void;
    };
    act(() => stream.onRun?.(collaborationRunView));

    await waitFor(() =>
      expect(mocks.conversation).toHaveBeenLastCalledWith(
        collaborationRunView.runId,
        expect.objectContaining({ enabled: true })
      )
    );

    await act(async () => resolveCreate?.({ ...collaborationRunView, status: 'succeeded' }));
  });

  it('shows the selected Agent execution reasoning inline', async () => {
    let runtimeRun: CollaborationRunView = collaborationRunView;
    mocks.conversation.mockImplementation(() => ({ data: runtimeRun, error: null }));
    let resolveCreate: ((conversation: CollaborationRunView) => void) | undefined;
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn(
        () =>
          new Promise<CollaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      ),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请审阅材料' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalled());
    const stream = mocks.createOptions.mock.calls[0]?.[1] as {
      onRun?: (conversation: CollaborationRunView) => void;
    };

    runtimeRun = {
      ...collaborationRunView,
      steps: [
        {
          ...collaborationRunView.steps[0],
          agentLoop: {
            status: 'running',
            turns: [
              {
                number: 1,
                steps: [{ kind: 'analysis', status: 'running' }]
              }
            ]
          },
          outputDeltas: [
            {
              sequence: 1,
              kind: 'reasoning',
              turn: 1,
              text: '执行阶段：检查材料风险。',
              createdAt: '2026-08-14T01:02:05Z'
            }
          ]
        }
      ]
    };
    act(() => stream.onRun?.(runtimeRun));

    // The author's recorded reasoning remains visible alongside its status.
    await screen.findAllByRole('status');
    expect(screen.queryByLabelText('reasoning')).toBeNull();
    expect(await screen.findByText('执行阶段：检查材料风险。')).toBeTruthy();
    expect(screen.queryByText('规划阶段：选择审阅智能体。')).toBeNull();

    runtimeRun = {
      ...runtimeRun,
      status: 'succeeded',
      presentation: succeededPresentation,
      steps: runtimeRun.steps.map((step) => ({ ...step, status: 'succeeded' as const }))
    };
    act(() => stream.onRun?.(runtimeRun));
    expect(await screen.findByText('执行阶段：检查材料风险。')).toBeTruthy();

    await act(async () => resolveCreate?.(runtimeRun));
  });

  // Ordinary messages stay in the conversation; writes require form confirmation.
  it('routes an automation intent through the collaboration backbone', async () => {
    const startCollaboration = mocks.startRun().mutateAsync;

    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '帮我创建一个自动任务，每天教我一句单词' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(startCollaboration).toHaveBeenCalledTimes(1));
    expect(startCollaboration.mock.calls[0][0]).toMatchObject({
      message: '帮我创建一个自动任务，每天教我一句单词',
      failurePolicy: 'replan'
    });
    expect(screen.queryByRole('status', { name: '自动任务对话' })).toBeNull();
    expect(screen.queryByText('你希望我定时帮你做什么？')).toBeNull();
    expect(mocks.createAutomationTask).not.toHaveBeenCalled();
  });

  it('keeps plain automation chat questions in the collaboration instead of a local FSM', async () => {
    const startCollaboration = mocks.startRun().mutateAsync;

    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '帮我创建一个自动任务' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(startCollaboration).toHaveBeenCalledTimes(1));
    expect(startCollaboration.mock.calls[0][0].message).toBe('帮我创建一个自动任务');
    expect(mocks.createAutomationTask).not.toHaveBeenCalled();
  });

  it('offers scheduled result lines after a live run finishes and hands the choice to Automation MCP', async () => {
    mocks.aaasAgents.mockReturnValue({
      data: [{ id: 'execution-agent', name: '验收执行智能体', status: 'enabled' }],
      isLoading: false,
      error: null
    });
    let runtimeRun: CollaborationRunView = {
      ...collaborationRunView,
      runId: 'run-scheduled-follow-up',
      collaborationId: 'collaboration-scheduled-follow-up',
      goal: {
        ...collaborationRunView.goal,
        title: '整理项目会议待办'
      },
      steps: [
        {
          ...collaborationRunView.steps[0],
          status: 'running'
        }
      ]
    };
    mocks.conversation.mockImplementation(() => ({ data: runtimeRun, error: null }));
    let resolveCreate: ((run: CollaborationRunView) => void) | undefined;
    const startCollaboration = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<CollaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      )
      .mockResolvedValueOnce({
        ...runtimeRun,
        runId: 'run-automation-authoring',
        status: 'queued'
      });
    mocks.startRun.mockReturnValue({
      mutateAsync: startCollaboration,
      isPending: false,
      error: null,
      reset: vi.fn()
    });

    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请整理会议结论和有明确时间的待办' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalled());
    const stream = mocks.createOptions.mock.calls.at(-1)?.[1] as {
      onRun?: (run: CollaborationRunView) => void;
    };
    act(() => stream.onRun?.(runtimeRun));
    expect(screen.queryByRole('dialog', { name: '检测到可创建的自动任务' })).toBeNull();
    expect(screen.queryByRole('region', { name: '定时任务建议' })).toBeNull();

    runtimeRun = {
      ...runtimeRun,
      status: 'succeeded',
      presentation: succeededPresentation,
      updatedAt: '2026-08-14T01:03:00Z',
      result: {
        answer:
          '## 待办与负责人\n- 明天上午 09:00：提醒我召开项目启动会。\n- 每周五 18:00：汇总项目风险并发送周报。'
      },
      steps: [
        {
          ...runtimeRun.steps[0],
          status: 'succeeded',
          output: { answer: '工具输出：明天 08:00 检查内部索引。' }
        }
      ]
    };
    act(() => stream.onRun?.(runtimeRun));

    const suggestion = await screen.findByRole('region', { name: '定时任务建议' });
    expect(screen.queryByRole('dialog', { name: '检测到可创建的自动任务' })).toBeNull();
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBeTruthy();
    expect(mocks.createAutomationTask).not.toHaveBeenCalled();
    const choices = within(suggestion).getAllByRole('radio');
    expect(choices).toHaveLength(2);
    fireEvent.click(choices[1]!);
    const confirm = within(suggestion).getByRole('button', { name: '核对并创建' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    const selected = '每周五 18:00：汇总项目风险并发送周报。';
    await screen.findByRole('dialog', { name: '确认定时任务' });
    expect(startCollaboration).toHaveBeenCalledTimes(1);
    expect(mocks.confirmAutomation).not.toHaveBeenCalled();
    expect((screen.getByLabelText('任务描述') as HTMLTextAreaElement).value).toBe(selected);
    fireEvent.mouseDown(screen.getByRole('combobox', { name: '执行智能体' }));
    fireEvent.click((await screen.findAllByText('验收执行智能体')).at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: '确认创建' }));
    await waitFor(() => expect(mocks.confirmAutomation).toHaveBeenCalledTimes(1));
    expect(mocks.confirmAutomation.mock.calls[0][0]).toMatchObject({
      prompt: selected,
      agentId: 'execution-agent',
      idempotencyKey: 'collaboration-automation:run-scheduled-follow-up:candidate-1',
      schedule: { kind: 'weekly', time: '18:00', weekdays: [5] }
    });
    expect(startCollaboration).toHaveBeenCalledTimes(1);
    await screen.findByText('任务已创建');

    await act(async () => resolveCreate?.(runtimeRun));
  });

  it('lets the user keep chatting without confirming a scheduled-task suggestion', async () => {
    let runtimeRun: CollaborationRunView = {
      ...collaborationRunView,
      runId: 'run-scheduled-optional-confirm',
      collaborationId: 'collaboration-scheduled-optional-confirm',
      goal: {
        ...collaborationRunView.goal,
        title: '整理项目会议待办'
      },
      steps: [
        {
          ...collaborationRunView.steps[0],
          status: 'running'
        }
      ]
    };
    mocks.conversation.mockImplementation(() => ({ data: runtimeRun, error: null }));
    let resolveCreate: ((run: CollaborationRunView) => void) | undefined;
    const startCollaboration = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<CollaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      )
      .mockResolvedValueOnce({
        ...runtimeRun,
        runId: 'run-follow-up',
        status: 'queued'
      });
    mocks.startRun.mockReturnValue({
      mutateAsync: startCollaboration,
      isPending: false,
      error: null,
      reset: vi.fn()
    });

    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请整理会议结论和有明确时间的待办' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalled());
    const stream = mocks.createOptions.mock.calls.at(-1)?.[1] as {
      onRun?: (run: CollaborationRunView) => void;
    };
    act(() => stream.onRun?.(runtimeRun));

    runtimeRun = {
      ...runtimeRun,
      status: 'succeeded',
      presentation: succeededPresentation,
      result: {
        answer: '## 待办\n- 明天上午 09:00：提醒我召开项目启动会。'
      },
      steps: runtimeRun.steps.map((step) => ({ ...step, status: 'succeeded' as const }))
    };
    act(() => stream.onRun?.(runtimeRun));

    await act(async () => resolveCreate?.(runtimeRun));
    const suggestion = await screen.findByRole('region', { name: '定时任务建议' });
    const composer = screen.getByRole('textbox', { name: '消息输入' });
    expect(screen.queryByRole('dialog', { name: '检测到可创建的自动任务' })).toBeNull();
    fireEvent.change(composer, { target: { value: '先把会议纪要再压缩一版' } });
    expect((composer as HTMLTextAreaElement).value).toBe('先把会议纪要再压缩一版');
    fireEvent.click(within(suggestion).getByRole('button', { name: '暂不创建' }));
    expect(screen.queryByRole('region', { name: '定时任务建议' })).toBeNull();
    expect(startCollaboration).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(startCollaboration).toHaveBeenCalledTimes(2));
    expect(startCollaboration.mock.calls[1][0].message).toBe('先把会议纪要再压缩一版');
    expect(startCollaboration.mock.calls[1][0].message).not.toContain('automation-admin MCP');
    expect(screen.queryByRole('region', { name: '定时任务建议' })).toBeNull();

    await act(async () => resolveCreate?.(runtimeRun));
  });

  it('offers suggestions independently of a historical agent display name', async () => {
    let runtimeRun: CollaborationRunView = {
      ...collaborationRunView,
      runId: 'run-existing-automation-authoring',
      goal: { ...collaborationRunView.goal, title: '创建每周风险汇总' },
      steps: [
        {
          ...collaborationRunView.steps[0],
          agentName: '创建助手',
          status: 'running'
        }
      ]
    };
    mocks.conversation.mockImplementation(() => ({ data: runtimeRun, error: null }));
    let resolveCreate: ((run: CollaborationRunView) => void) | undefined;
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn(
        () =>
          new Promise<CollaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      ),
      isPending: false,
      error: null,
      reset: vi.fn()
    });

    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '每周五 18:00 帮我汇总项目风险' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalled());
    const stream = mocks.createOptions.mock.calls.at(-1)?.[1] as {
      onRun?: (run: CollaborationRunView) => void;
    };
    act(() => stream.onRun?.(runtimeRun));

    runtimeRun = {
      ...runtimeRun,
      status: 'succeeded',
      presentation: succeededPresentation,
      result: { answer: '每周五 18:00：汇总项目风险并发送周报。' },
      steps: runtimeRun.steps.map((step) => ({ ...step, status: 'succeeded' as const }))
    };
    act(() => stream.onRun?.(runtimeRun));

    expect(
      (await screen.findAllByText('每周五 18:00：汇总项目风险并发送周报。')).length
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog', { name: '检测到可创建的自动任务' })).toBeNull();
    expect(screen.getByRole('region', { name: '定时任务建议' })).toBeTruthy();
    await act(async () => resolveCreate?.(runtimeRun));
  });

  it('keeps program output visible without proposing an automatic task at completion', async () => {
    let runtimeRun: CollaborationRunView = {
      ...collaborationRunView,
      runId: 'run-code-output',
      collaborationId: 'collaboration-code-output',
      status: 'running',
      steps: collaborationRunView.steps.map((step) => ({ ...step, status: 'running' as const }))
    };
    mocks.conversation.mockImplementation(() => ({ data: runtimeRun, error: null }));
    let resolveCreate: ((run: CollaborationRunView) => void) | undefined;
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn(
        () =>
          new Promise<CollaborationRunView>((resolve) => {
            resolveCreate = resolve;
          })
      ),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请运行排期计算器，核对日期后交付源码项目' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalled());
    const stream = mocks.createOptions.mock.calls.at(-1)?.[1] as {
      onRun?: (run: CollaborationRunView) => void;
    };
    act(() => stream.onRun?.(runtimeRun));
    runtimeRun = {
      ...runtimeRun,
      status: 'succeeded',
      presentation: succeededPresentation,
      result: {
        answer:
          '排期示例已核验。\n**1. 新版确实包含停工日期功能**。已读取项目当前内容确认：周六周日照常跳过，停工日同样不排班。\n这次改动新增可配置不工作日期。没有遗留未完成的工作，两个版本加上说明已全部交付。\n```text\n起始日期（上一阶段收工交付）: 2026-09-21（周一）\n```'
      },
      steps: runtimeRun.steps.map((step) => ({ ...step, status: 'succeeded' as const }))
    };
    act(() => stream.onRun?.(runtimeRun));
    expect((await screen.findAllByText(/起始日期（上一阶段收工交付）/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: '定时任务建议' })).toBeNull();
    expect(mocks.createAutomationTask).not.toHaveBeenCalled();
    await act(async () => resolveCreate?.(runtimeRun));
  });

  it('does not reopen the scheduled-task suggestion for completed history', async () => {
    const completed: CollaborationRunView = {
      ...collaborationRunView,
      runId: 'run-scheduled-history',
      status: 'succeeded',
      presentation: succeededPresentation,
      result: { answer: '明天 09:00：提醒我提交项目复盘。' }
    };
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: completed.runId,
            title: '项目复盘安排',
            goal: completed.goal,
            status: completed.status,
            collaborationId: completed.collaborationId,
            createdAt: completed.createdAt,
            updatedAt: completed.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        title: '项目复盘安排',
        runs: [{ ...completed, message: '整理复盘待办' }]
      },
      error: null
    });

    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /项目复盘安排/ }));
    expect(await screen.findByText('明天 09:00：提醒我提交项目复盘。')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: '检测到可创建的自动任务' })).toBeNull();
    expect(screen.queryByRole('region', { name: '定时任务建议' })).toBeNull();
  });

  it('keeps streamed typewriter output at the bottom until the user scrolls away', async () => {
    vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }));
    mocks.startRun.mockReturnValue({
      mutateAsync: vi.fn(() => new Promise(() => undefined)),
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请持续流式输出' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    const conversation = await screen.findByRole('log', { name: '协作消息' });
    let scrollTop = 0;
    Object.defineProperties(conversation, {
      scrollHeight: { configurable: true, get: () => 900 },
      clientHeight: { configurable: true, get: () => 300 },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        }
      }
    });
    // Admission/control-plane activity contains no child operation evidence,
    // so it cannot create a synthetic analysis disclosure.
    expect(within(conversation).queryByText(/规划思路|执行思路/)).toBeNull();
    expect(scrollTop).toBe(0);
  });

  it('requests task cancellation and shows the cancelling state', async () => {
    const cancelMutate = mocks.cancelConversation().mutateAsync;
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理本周项目进展并生成管理周报' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');
    await waitFor(() =>
      expect(screen.getByRole('complementary', { name: '协作详情区' })).toBeTruthy()
    );

    const executionPanel = screen.getByRole('complementary', { name: '协作详情区' });
    expect(within(executionPanel).queryByText('运行总览')).toBeNull();
    expect(within(executionPanel).queryByRole('button', { name: /停止当前执行/ })).toBeNull();

    const composer = screen.getByRole('region', { name: '消息输入区' });
    expect(composer.hasAttribute('data-agent-composer')).toBe(true);
    fireEvent.click(within(composer).getByRole('button', { name: '中断执行' }));
    await waitFor(() => expect(cancelMutate).toHaveBeenCalledTimes(1));
    expect(cancelMutate.mock.calls[0][0]).toEqual({
      collaborationId: collaborationRunView.collaborationId,
      runId: collaborationRunView.runId
    });

    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'cancelling',
        presentation: cancellingPresentation,
        cancelRequestedAt: '2026-08-14T01:03:00Z'
      },
      error: null
    });
    // The mocked stream hook serves fresh data on re-render: toggle the status
    // panel to simulate delivery of the next SSE snapshot.
    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    await toggleRunDetails();
    await waitFor(() =>
      expect(
        within(screen.getByRole('log', { name: '协作消息' })).getByText('执行停止中')
      ).toBeTruthy()
    );
    fireEvent.click(within(composer).getByRole('button', { name: '中断执行' }));
    expect(cancelMutate).toHaveBeenCalledTimes(1);
    expect((composer.querySelector('.agent-home-send') as HTMLButtonElement).disabled).toBe(true);
    expect(composer.querySelector('.agent-home-send')?.getAttribute('data-action-state')).toBe(
      'disabled'
    );
  });

  it('stops the original run from its body wait notice and lets an unsent request retry', async () => {
    const cancelMutate = mocks.cancelConversation().mutateAsync;
    cancelMutate.mockRejectedValueOnce(new Error('temporarily offline'));
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        status: 'running',
        steps: [],
        result: undefined,
        presentation: {
          ...activePresentation,
          lifecycle: 'waiting',
          label: '等待文档更新',
          detail: '满足“v3”后继续。'
        },
        eventWaits: [
          {
            id: 'original-wait',
            matterId: 'matter-1',
            objectType: 'document_version',
            objectRef: 'office-release',
            expectedCondition: 'v3',
            state: 'pending',
            label: '等待文档更新',
            detail: '满足“v3”后，继续当前任务。',
            startedAt: collaborationRunView.createdAt,
            deadline: '2026-09-10T00:00:00Z'
          }
        ]
      },
      error: null
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '等待原文档v3后继续发布准备' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    const stop = await screen.findByRole('button', { name: '停止等待' });
    const history = screen.getByRole('region', { name: '最近协作列表' });
    expect(within(history).getByText('等待条件')).toBeTruthy();
    expect(within(history).queryByText('运行中')).toBeNull();
    fireEvent.click(stop);
    await waitFor(() => expect(cancelMutate).toHaveBeenCalledTimes(1));
    expect(cancelMutate.mock.calls[0][0]).toEqual({
      collaborationId: collaborationRunView.collaborationId,
      runId: collaborationRunView.runId
    });
    await screen.findByText('取消结果尚未确认，请核对最新状态后重试');
    expect(screen.getByRole('status', { name: '条件等待' }).textContent).toContain('等待文档更新');
    fireEvent.click(screen.getByRole('button', { name: '停止等待' }));
    await waitFor(() => expect(cancelMutate).toHaveBeenCalledTimes(2));
  });

  it('keeps one send-or-interrupt control when the backend also offers pause', async () => {
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        presentation: { ...activePresentation, allowedActions: ['pause', 'cancel'] }
      },
      error: null
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理本周项目进展' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    const composer = screen.getByRole('region', { name: '消息输入区' });
    expect(await within(composer).findByRole('button', { name: '中断执行' })).toBeTruthy();
    expect(composer.querySelectorAll('.agent-home-send')).toHaveLength(1);
    expect(within(composer).queryByRole('button', { name: '暂停执行' })).toBeNull();
    expect(within(composer).queryByRole('button', { name: '继续执行' })).toBeNull();
    fireEvent.change(within(composer).getByRole('textbox', { name: '消息输入' }), {
      target: { value: '补充验收标准' }
    });
    expect(
      within(composer).getByRole('button', { name: '发送消息' }).hasAttribute('disabled')
    ).toBe(false);
    expect(within(composer).queryByRole('button', { name: '中断执行' })).toBeNull();
    expect(mocks.pauseConversation().mutateAsync).not.toHaveBeenCalled();
    expect(mocks.continueConversation().mutateAsync).not.toHaveBeenCalled();
  });

  it('interrupts planning before the task receives a durable id', async () => {
    let admissionPending = false;
    const cancelAdmission = vi.fn();
    mocks.startRun.mockImplementation(() => ({
      mutateAsync: vi.fn(() => {
        admissionPending = true;
        return new Promise(() => undefined);
      }),
      isPending: admissionPending,
      error: null,
      reset: vi.fn(),
      cancelAdmission
    }));
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请建立执行计划后等待处理' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const composer = screen.getByRole('region', { name: '消息输入区' });
    const stop = await within(composer).findByRole('button', { name: '中断执行' });
    expect((stop as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(stop);

    expect(cancelAdmission).toHaveBeenCalledTimes(1);
    expect(mocks.cancelConversation().mutateAsync).not.toHaveBeenCalled();
  });

  it('shows only runnable agents in the composer collaborator catalog', async () => {
    mocks.aaasAgents.mockReturnValue({
      data: [
        {
          id: 'ta-report',
          name: '报告智能体',
          subtitle: '把进展整理成报告',
          status: 'enabled',
          tenantStatus: 'enabled'
        },
        {
          id: 'ta-disabled',
          name: '已下线智能体',
          subtitle: '不应出现',
          status: 'disabled'
        },
        {
          id: 'ta-private-other',
          name: '别人的私有智能体',
          subtitle: '不应出现',
          status: 'enabled',
          tenantStatus: 'enabled',
          ownerUserId: 'someone-else',
          visibilityPolicy: { scope: 'private' }
        },
        {
          id: 'ta-mine',
          name: '我创建的智能体',
          subtitle: '自己可见',
          status: 'enabled',
          tenantStatus: 'enabled',
          ownerUserId: 'user-zhou',
          visibilityPolicy: { scope: 'private' }
        }
      ],
      isLoading: false,
      error: null
    });
    renderPage();

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.click(screen.getByRole('button', { name: '打开扩展菜单' }));

    const panel = await screen.findByRole('menu', { name: '添加内容' });
    fireEvent.mouseEnter(within(panel).getByRole('menuitem', { name: '智能体' }));
    const agentOption = within(panel).getByRole('option', { name: /报告智能体/ });
    expect(agentOption.textContent).toContain('把进展整理成报告');
    expect(within(panel).getByRole('option', { name: /我创建的智能体/ })).toBeTruthy();
    expect(within(panel).queryByText('已下线智能体')).toBeNull();
    expect(within(panel).queryByText('别人的私有智能体')).toBeNull();
    expect(within(panel).queryByRole('region', { name: '插件' })).toBeNull();

    fireEvent.click(agentOption);
    expect((input as HTMLTextAreaElement).value).toBe('@报告智能体 ');
    expect(screen.getByRole('button', { name: '移除智能体 报告智能体' })).toBeTruthy();
    expect(screen.queryByRole('menu', { name: '添加内容' })).toBeNull();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('uses @ to designate an agent from the root multi-agent composer', async () => {
    mocks.aaasAgents.mockReturnValue({
      data: [
        {
          id: 'ta-report',
          name: '报告智能体',
          subtitle: '把进展整理成报告',
          status: 'enabled',
          tenantStatus: 'enabled'
        }
      ],
      isLoading: false,
      error: null
    });
    const createMutate = mocks.startRun().mutateAsync;
    renderPage();

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '@报' } });
    const mentionMenu = screen.getByRole('listbox', { name: '选择智能体' });
    fireEvent.click(within(mentionMenu).getByRole('option', { name: /报告智能体/ }));

    expect((input as HTMLTextAreaElement).value).toBe('@报告智能体 ');
    await waitFor(() => expect(document.activeElement).toBe(input));
    expect((input as HTMLTextAreaElement).selectionStart).toBe(
      (input as HTMLTextAreaElement).value.length
    );
    expect((input as HTMLTextAreaElement).selectionEnd).toBe(
      (input as HTMLTextAreaElement).value.length
    );
    expect(screen.getByRole('button', { name: '移除智能体 报告智能体' })).toBeTruthy();
    fireEvent.change(input, { target: { value: '@报告智能体 整理本周进展' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      maxAgents: 1,
      maxParallelism: 1,
      agentIds: ['ta-report'],
      message: '整理本周进展',
      userMessage: '@报告智能体 整理本周进展'
    });
    const userMessage = await screen.findByLabelText('用户消息');
    expect(within(userMessage).getByLabelText('智能体 报告智能体')).toBeTruthy();
    expect(userMessage.textContent).toContain('整理本周进展');
  });

  it('hydrates a marketplace target as a directed @ mention on the collaboration home', async () => {
    const createMutate = mocks.startRun().mutateAsync;
    renderPage({
      pathname: '/',
      state: {
        mentionAgent: {
          id: 'ta-report',
          name: '报告智能体',
          subtitle: '把进展整理成报告'
        }
      }
    });

    expect(screen.getByRole('button', { name: '移除智能体 报告智能体' })).toBeTruthy();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '整理本周进展' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      maxAgents: 1,
      maxParallelism: 1,
      agentIds: ['ta-report'],
      message: '整理本周进展'
    });
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('agentId');
  });

  it('uses / to activate quick commands', async () => {
    renderPage();

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '/' } });
    const palette = screen.getByRole('listbox', { name: '选择快捷指令' });
    expect(
      within(palette)
        .getAllByRole('region')
        .map((section) => section.getAttribute('aria-label'))
    ).toEqual(['执行机制', '技能']);
    expect(within(palette).getByRole('menuitemradio', { name: /ReAct/ })).toBeTruthy();
    expect(within(palette).getByRole('option', { name: /总结/ })).toBeTruthy();
    fireEvent.click(within(palette).getByRole('option', { name: /总结/ }));
    expect((input as HTMLTextAreaElement).value).toContain('/总结');
    expect(screen.queryByRole('listbox', { name: '选择快捷指令' })).toBeNull();
  });

  it('uses + to search files, agents, and quick commands from the composer', async () => {
    mocks.aaasAgents.mockReturnValue({
      data: [
        {
          id: 'ta-report',
          name: '报告智能体',
          subtitle: '把进展整理成报告',
          status: 'enabled',
          tenantStatus: 'enabled'
        }
      ],
      isLoading: false,
      error: null
    });
    renderPage();

    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '+' } });
    const palette = screen.getByRole('menu', { name: '添加内容' });
    expect(within(palette).getByRole('menuitem', { name: '附件' })).toBeTruthy();
    expect(within(palette).getByRole('menuitem', { name: '执行机制' })).toBeTruthy();
    expect(within(palette).getByRole('menuitem', { name: '智能体' })).toBeTruthy();
    expect(within(palette).getByRole('menuitem', { name: '技能' })).toBeTruthy();
    fireEvent.mouseEnter(within(palette).getByRole('menuitem', { name: '智能体' }));
    expect(within(palette).getByRole('option', { name: /报告智能体/ })).toBeTruthy();
    fireEvent.mouseEnter(within(palette).getByRole('menuitem', { name: '执行机制' }));
    expect(within(palette).getByRole('menuitemradio', { name: /ReAct/ })).toBeTruthy();
    fireEvent.mouseEnter(within(palette).getByRole('menuitem', { name: '技能' }));
    expect(within(palette).getByRole('option', { name: /总结/ })).toBeTruthy();

    fireEvent.change(input, { target: { value: '+报告' } });
    const searchPalette = screen.getByRole('listbox', { name: '添加内容' });
    expect(within(searchPalette).queryByRole('option', { name: /附件/ })).toBeNull();
    expect(within(searchPalette).queryByRole('option', { name: /ReAct/ })).toBeNull();
    expect(within(searchPalette).queryByRole('option', { name: /总结/ })).toBeNull();
    expect(within(searchPalette).getByRole('option', { name: /报告智能体/ })).toBeTruthy();

    fireEvent.click(within(searchPalette).getByRole('option', { name: /报告智能体/ }));
    expect((input as HTMLTextAreaElement).value).toBe('@报告智能体 ');
    expect(screen.getByRole('button', { name: '移除智能体 报告智能体' })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(input));
  });

  it('keeps /agent?id= visually aligned with / while targeting the agent without an @ mention', async () => {
    const base = renderPage('/');
    const baseHeading = screen.getByRole('heading', { level: 1 }).textContent;
    const baseQuickActions = screen.getByRole('group', {
      name: '协作场景'
    }).textContent;
    const basePlaceholder = screen
      .getByRole('textbox', { name: '消息输入' })
      .getAttribute('placeholder');
    base.unmount();

    renderPage('/agent?id=grant-primary');

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(baseHeading);
    expect(screen.getByRole('group', { name: '协作场景' }).textContent).toBe(baseQuickActions);
    expect(screen.queryByText('智能体协作')).toBeNull();
    expect(screen.queryByRole('button', { name: /当前智能体/ })).toBeNull();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    expect(input.getAttribute('placeholder')).toContain('企业任务助手');
    expect(input.getAttribute('placeholder')).not.toBe(basePlaceholder);

    fireEvent.change(input, { target: { value: '整理本周进展' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const createMutate = mocks.startRun().mutateAsync;
    await waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
    expect(createMutate.mock.calls[0][0]).toMatchObject({
      agentId: 'agent-primary',
      message: '整理本周进展',
      maxAgents: 1
    });
    expect(createMutate.mock.calls[0][0].message).not.toContain('@企业任务助手');
    expect(createMutate.mock.calls[0][0]).not.toHaveProperty('collaborationId');
    expect(mocks.navigate).toHaveBeenCalledWith(
      '/agent?id=grant-primary&cid=3d2f1c4a-8b90-4e11-a222-b333c444d555'
    );
  });

  it('keeps durable approval inline and submits the signed decision', async () => {
    const approvalTask: CollaborationRunView = {
      ...collaborationRunView,
      status: 'waiting_approval',
      presentation: {
        ...waitingApprovalPresentation,
        allowedActions: [...waitingApprovalPresentation.allowedActions]
      },
      approvalRequest: {
        type: 'approval_request',
        status: 'pending',
        interactionId: 'approval-1',
        title: '开始执行这轮任务？',
        description: '',
        risk: '按已发布权限执行，不会扩大权限。',
        expectedVersion: 1,
        details: [{ label: '步骤 1', value: '企业任务助手 · 执行' }],
        approve: {
          label: '开始执行',
          decisionKey: 'decision-approve-1',
          decisionDigest: `sha256:${'a'.repeat(64)}`
        },
        reject: {
          label: '拒绝',
          decisionKey: 'decision-reject-1',
          decisionDigest: `sha256:${'b'.repeat(64)}`
        }
      },
      permissionMode: 'always_ask'
    };
    mocks.conversation.mockReturnValue({ data: approvalTask, error: null });
    const decideMutate = mocks.decideApproval().mutateAsync;
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '检查付款申请' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');

    const card = await screen.findByRole('region', { name: '需要你的批准' });
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBeTruthy();
    // The decision lives inline in the transcript while the composer remains editable.
    expect(card.closest('.collaboration-interaction-message-slot')).not.toBeNull();
    expect(screen.getByRole('log', { name: '协作消息' }).contains(card)).toBe(true);
    expect(
      within(screen.getByRole('region', { name: '消息输入区' })).queryByRole('button', {
        name: /开始执行|拒绝/
      })
    ).toBeNull();
    expect(within(card).queryByText('执行计划已就绪')).toBeNull();
    expect(within(card).queryByText('需要确认')).toBeNull();
    expect(within(card).queryByText('请确认是否按此计划继续')).toBeNull();
    expect(await screen.findByLabelText('等待批准')).toBeTruthy();
    const tracePanel = screen.getByRole('complementary', { name: '协作详情区' });
    expect(within(tracePanel).queryByText('操作确认')).toBeNull();
    expect(within(card).getByText('开始执行「形成管理周报」？')).toBeTruthy();
    expect(within(card).getByText('企业任务助手')).toBeTruthy();
    expect(within(card).getByText('授权范围：本轮规划')).toBeTruthy();
    expect(within(card).getByText('仅启动上方规划，后续操作仍按本轮权限策略检查。')).toBeTruthy();
    expect(within(card).queryByText('执行步骤')).toBeNull();
    expect(within(card).queryByText('参与智能体')).toBeNull();
    expect(within(card).getByText('按已发布权限执行，不会扩大权限。')).toBeTruthy();
    expect(screen.queryByText('执行计划正在等待审批')).toBeNull();
    expect(screen.queryByLabelText('智能体回复')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: '批准本轮规划' }));

    await waitFor(() => expect(decideMutate).toHaveBeenCalledTimes(1));
    expect(decideMutate.mock.calls[0][0]).toEqual({
      collaborationId: collaborationRunView.collaborationId,
      runId: collaborationRunView.runId,
      body: {
        interactionId: 'approval-1',
        approved: true,
        decisionKey: 'decision-approve-1',
        decisionDigest: `sha256:${'a'.repeat(64)}`,
        expectedVersion: 1
      }
    });
    expect(screen.getByRole('region', { name: '需要你的批准' })).toBe(card);
  });

  it('keeps a stopped run readonly when the restored query still contains an old question', async () => {
    const stopped: CollaborationRunView = {
      ...waitingHumanHelpRun,
      status: 'cancelled',
      presentation: {
        ...waitingHumanHelpRun.presentation,
        lifecycle: 'terminal',
        label: '已停止',
        detail: '本轮执行已停止',
        activity: '本轮执行已停止',
        tone: 'neutral',
        allowedActions: []
      },
      inputResults: [
        {
          interactionId: 'answered-before-stop',
          prompt: '目标读者',
          answer: '研发同事',
          requestedAt: waitingHumanHelpRun.createdAt,
          completedAt: waitingHumanHelpRun.updatedAt
        }
      ],
      approvalHistory: [
        {
          type: 'approval_request',
          interactionId: 'rejected-before-stop',
          status: 'rejected',
          scope: 'run',
          stepId: '',
          title: '创建验收草稿',
          description: '本地草稿',
          details: [],
          approved: false,
          decidedBy: 'user-zhou',
          decidedAt: waitingHumanHelpRun.updatedAt
        }
      ]
    };
    mocks.conversation.mockReturnValue({ data: stopped, error: null });
    mocks.collaborations.mockReturnValue({
      data: {
        data: [
          {
            latestRunId: stopped.runId,
            title: '创建验收草稿',
            goal: stopped.goal,
            status: stopped.status,
            collaborationId: stopped.collaborationId,
            createdAt: stopped.createdAt,
            updatedAt: stopped.updatedAt
          }
        ]
      },
      isLoading: false,
      error: null
    });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: stopped.collaborationId,
        runs: [{ ...stopped, message: '创建验收草稿' }]
      },
      error: null
    });
    renderPage(`/?cid=${stopped.collaborationId}`);
    expect(await screen.findByText('已拒绝')).toBeTruthy();
    expect(screen.queryByRole('radiogroup', { name: '汇报范围' })).toBeNull();
    expect(screen.queryByRole('region', { name: '需要补充信息' })).toBeNull();
    expect(screen.getByRole('textbox', { name: '消息输入' }).getAttribute('placeholder')).toBe(
      '继续补充要求，或输入新的请求…'
    );
    expect(screen.getByText('研发同事')).toBeTruthy();
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    expect(mocks.provideInput().mutateAsync).not.toHaveBeenCalled();
  });

  it('shows parallel durable input requests as independent cards and answers the exact wait', async () => {
    const waitingTask: CollaborationRunView = {
      ...collaborationRunView,
      status: 'waiting_input',
      presentation: {
        lifecycle: 'waiting',
        stage: 2,
        label: '等待补充信息',
        detail: '补充后将从当前位置继续执行',
        activity: '智能体正在等待你的回复',
        tone: 'waiting',
        allowedActions: ['cancel']
      },
      inputRequests: [
        {
          type: 'input_request',
          status: 'pending',
          interactionId: 'input-safe-1',
          stepId: 'step-01',
          agentName: '企业任务助手',
          prompt: '通知准备在什么时候发送？',
          options: ['现在', '明天上午'],
          expectedVersion: 3,
          requestedAt: '2026-08-21T09:00:00Z',
          deadline: '2026-08-21T12:00:00Z'
        },
        {
          type: 'input_request',
          status: 'pending',
          interactionId: 'input-safe-2',
          stepId: 'step-02',
          agentName: '会议协调助手',
          prompt: '请补充参会人范围。',
          options: [],
          expectedVersion: 1,
          deadline: '2026-08-21T12:30:00Z'
        }
      ]
    };
    mocks.conversation.mockReturnValue({ data: waitingTask, error: null });
    const provideMutate = mocks.provideInput().mutateAsync;
    renderPage();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '安排明天的会议通知' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    const heading = await screen.findByRole('heading', { name: /通知准备在什么时候发送/ });
    const timing = heading.closest('section')!;
    const inputMessage = timing.closest('[aria-label="信息收集卡片"]')!;
    expect(within(inputMessage as HTMLElement).getByText('企业任务助手')).toBeTruthy();
    expect(inputMessage.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-08-21T09:00:00Z'
    );
    expect(within(timing).getByLabelText('第 1 步，共 2 步')).toBeTruthy();
    // Parallel questions render as independent durable cards in one body.
    const transcript = screen.getByRole('log', { name: '协作消息' });
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBeTruthy();
    expect(transcript.contains(timing)).toBe(true);
    expect(within(timing).getByRole('heading', { name: /通知准备在什么时候发送/ })).toBeTruthy();
    expect(within(transcript).getByText('通知准备在什么时候发送？')).toBeTruthy();
    const attendees = within(transcript).getByRole('textbox', {
      name: '会议协调助手收集的信息'
    });
    expect(within(transcript).getByText('请补充参会人范围。')).toBeTruthy();
    expect(within(transcript).queryByText('第 1 步，共 2 步')).toBeNull();
    // Answering one card never touches the other card's identity.
    fireEvent.click(within(timing).getByRole('radio', { name: '明天上午' }));
    fireEvent.click(within(timing).getByRole('button', { name: /下一步|确认继续/ }));

    await waitFor(() => expect(provideMutate).toHaveBeenCalledTimes(1));
    expect(provideMutate.mock.calls[0][0]).toEqual({
      collaborationId: collaborationRunView.collaborationId,
      runId: collaborationRunView.runId,
      body: {
        interactionId: 'input-safe-1',
        answer: '明天上午',
        expectedVersion: 3
      }
    });
    expect(attendees).toBeTruthy();
  });

  function acceptedMessage(overrides = {}) {
    return {
      accepted: true,
      created: true,
      collaborationId: collaborationRunView.collaborationId,
      inputId: 'input-message',
      messageId: 'message-message',
      requestedMode: 'auto',
      delivery: 'next_step',
      status: 'pending',
      sourceRunId: collaborationRunView.runId,
      targetRunId: collaborationRunView.runId,
      createdAt: '2026-09-08T03:00:00Z',
      ...overrides
    };
  }

  it('keeps the composer draft and offers retry when the model directory fails', () => {
    const refetch = vi.fn();
    mocks.models.mockReturnValue({
      data: undefined,
      error: new Error('Model directory unavailable'),
      isLoading: false,
      refetch
    });
    renderPage();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '继续准备发布说明' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    expect((input as HTMLTextAreaElement).value).toBe('继续准备发布说明');
    expect(screen.getByRole('alert').textContent).toContain('模型列表加载失败');
    fireEvent.click(screen.getByRole('button', { name: '重新加载模型' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each(['click', 'enter', 'run transition', 'waiting'])(
    'uses the ordinary message sender during %s',
    async (method) => {
      if (method === 'waiting')
        mocks.conversation.mockReturnValue({ data: waitingHumanHelpRun, error: null });
      renderPage();
      const input = screen.getByRole('textbox', { name: '消息输入' });
      fireEvent.change(input, { target: { value: '帮我整理研究总结' } });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(''));
      const send = mocks.startRun().mutateAsync;
      send.mockResolvedValueOnce(
        acceptedMessage(
          method === 'run transition' ? { delivery: 'next_turn', targetRunId: '' } : {}
        )
      );
      fireEvent.change(input, { target: { value: '我希望能够更多地体现 Agent 协作' } });
      if (method === 'enter') fireEvent.keyDown(input, { key: 'Enter' });
      else fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
      const body = send.mock.calls[1][0];
      expect(body).toMatchObject({
        collaborationId: collaborationRunView.collaborationId,
        message: '我希望能够更多地体现 Agent 协作'
      });
      expect(body).not.toHaveProperty('mode');
      expect(body).not.toHaveProperty('expectedRunId');
      expect(body).not.toHaveProperty('interactionId');
      await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(''));
      expect(
        within(screen.getByRole('log', { name: '协作消息' }))
          .getByText('我希望能够更多地体现 Agent 协作')
          .closest('section')
          ?.getAttribute('aria-label')
      ).toBe('用户消息');
      expect(mocks.appendInput().mutateAsync).not.toHaveBeenCalled();
      expect(mocks.provideInput().mutateAsync).not.toHaveBeenCalled();
      expect(mocks.cancelConversation().mutateAsync).not.toHaveBeenCalled();
      expect(screen.queryByRole('region', { name: '候选队列' })).toBeNull();
    }
  );

  it('completes an information collection interaction without sending a user message', async () => {
    mocks.conversation.mockReturnValue({ data: waitingHumanHelpRun, error: null });
    renderPage();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '完成本周汇报' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    const card = await screen.findByRole('region', { name: '汇报范围' });
    const complete = mocks.provideInput().mutateAsync;
    fireEvent.change(input, { target: { value: '仍在编辑的草稿' } });
    fireEvent.click(within(card).getByRole('radio', { name: '本周' }));
    fireEvent.click(within(card).getByRole('button', { name: '提交并继续' }));
    await waitFor(() => expect(complete).toHaveBeenCalledTimes(1));
    expect(complete.mock.calls[0][0]).toMatchObject({
      runId: waitingHumanHelpRun.runId,
      body: {
        interactionId: 'host-input-safe-1',
        expectedVersion: 2,
        source: 'form',
        result: { version: '1', schemaId: 'report-range', answers: { range: { value: 'week' } } }
      }
    });
    expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1);
    expect((input as HTMLTextAreaElement).value).toBe('仍在编辑的草稿');
    expect(screen.queryByRole('region', { name: '用户消息' })?.textContent).not.toContain(
      '我已完成'
    );
  });

  it.each(['running', 'waiting'])(
    'retains a failed message and newer typing and prevents double delivery while %s',
    async (state) => {
      if (state === 'waiting')
        mocks.conversation.mockReturnValue({ data: waitingHumanHelpRun, error: null });
      renderPage();
      const input = screen.getByRole('textbox', { name: '消息输入' });
      fireEvent.change(input, { target: { value: '整理项目' } });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(''));
      const send = mocks.startRun().mutateAsync;
      let reject!: (error: Error) => void;
      send.mockReturnValueOnce(
        new Promise((_, fail) => {
          reject = fail;
        })
      );
      fireEvent.change(input, { target: { value: '重点是预算执行' } });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(send).toHaveBeenCalledTimes(2);
      await act(async () => reject(new Error('offline')));
      expect((input as HTMLTextAreaElement).value).toBe('重点是预算执行');
      await screen.findByText('发送结果尚未确认，请重试核对。输入和附件已保留。');
      let resolve!: (value: ReturnType<typeof acceptedMessage>) => void;
      send.mockReturnValueOnce(
        new Promise((accept) => {
          resolve = accept;
        })
      );
      fireEvent.keyDown(input, { key: 'Enter' });
      fireEvent.change(input, { target: { value: '下一条还在编辑' } });
      await act(async () => resolve(acceptedMessage()));
      expect(send).toHaveBeenCalledTimes(3);
      expect(send.mock.calls[2][0]).toEqual(send.mock.calls[1][0]);
      expect((input as HTMLTextAreaElement).value).toBe('下一条还在编辑');
    }
  );

  it.each(['running', 'waiting'])(
    'sends files with or without text through the ordinary sender while %s',
    async (state) => {
      if (state === 'waiting')
        mocks.conversation.mockReturnValue({ data: waitingHumanHelpRun, error: null });
      renderPage();
      const input = screen.getByRole('textbox', { name: '消息输入' });
      fireEvent.change(input, { target: { value: '整理项目' } });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect((input as HTMLTextAreaElement).value).toBe(''));
      const send = mocks.startRun().mutateAsync;
      const uploaded = {
        id: 'supplemental-file',
        name: 'brief.md',
        mediaType: 'text/markdown',
        sizeBytes: 25,
        contentDigest: 'sha256:' + 'a'.repeat(64),
        extractedCharacters: 25,
        truncated: false,
        status: 'ready' as const,
        createdAt: '2026-09-08T03:00:00Z'
      };
      let finishUpload!: (file: typeof uploaded) => void;
      mocks.uploadAttachment().mutateAsync.mockReturnValue(
        new Promise((resolve) => {
          finishUpload = resolve;
        })
      );
      fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
        target: { files: [new File(['项目背景'], 'brief.md', { type: 'text/markdown' })] }
      });
      expect(screen.getByRole('button', { name: '发送消息' }).hasAttribute('disabled')).toBe(true);
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(send).toHaveBeenCalledTimes(1);
      await act(async () => finishUpload(uploaded));
      send.mockRejectedValueOnce(new Error('offline'));
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await screen.findByText('发送结果尚未确认，请重试核对。输入和附件已保留。');
      expect(screen.getByRole('button', { name: '移除附件 brief.md' })).toBeTruthy();
      send.mockResolvedValueOnce(acceptedMessage());
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: '移除附件 brief.md' })).toBeNull()
      );
      expect(send).toHaveBeenCalledTimes(3);
      expect(send.mock.calls[2][0]).toEqual(send.mock.calls[1][0]);
      expect(send.mock.calls[2][0]).toMatchObject({
        attachmentIds: ['supplemental-file'],
        message: expect.any(String)
      });
      expect(send.mock.calls[2][0].message).not.toContain('项目背景');
      expect(screen.getByRole('button', { name: '预览附件 brief.md' })).toBeTruthy();
    }
  );

  it.each(['waiting', 'running'])(
    'includes quoted messages, document selections and annotations while %s',
    async (state) => {
      mocks.conversation.mockReturnValue({
        data: state === 'waiting' ? waitingHumanHelpRun : collaborationRunView,
        error: null
      });
      renderPage();
      fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
        target: { value: '参考项目资料制作汇报' }
      });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      if (state === 'waiting') await screen.findByRole('region', { name: '汇报范围' });
      else await screen.findByRole('button', { name: '中断执行' });
      mocks.startRun().mutateAsync.mockResolvedValueOnce(acceptedMessage());
      const selection = {
        documentId: 'doc-review',
        version: 3,
        digest: 'a'.repeat(64),
        format: 'pptx',
        slideId: 'slide-1',
        elementId: 'title',
        name: '计划.pptx',
        label: '标题'
      };
      const annotation = {
        id: 'annotation-title',
        selection,
        text: '标题缩短到十个字。',
        status: 'open',
        createdAt: '2026-08-29T03:00:00Z',
        updatedAt: '2026-08-29T03:00:00Z'
      };
      const snapshotOfficeReviewAnnotations = vi.fn();
      mocks.officePreview.mockReturnValue({
        officePreview: null,
        officePreviewOpen: true,
        officeSelection: selection,
        officeAgentRequest: { id: 'supplemental-selection', selection, annotations: [annotation] },
        officeModificationAnnotations: [annotation],
        clearOfficeAgentRequest: vi.fn(),
        snapshotOfficeReviewAnnotations
      });
      fireEvent.click(
        within(screen.getByLabelText('用户消息')).getByRole('button', { name: '引用消息' })
      );
      await screen.findByRole('region', { name: '已引用文件内容' });
      const input = screen.getByRole('textbox', { name: '消息输入' });
      fireEvent.change(input, { target: { value: '目标在引用消息里，按这条批注调整标题' } });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      const submit = mocks.startRun().mutateAsync;
      await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
      const body = submit.mock.calls[1][0];
      const context = body.message;
      expect(context).toContain('参考项目资料制作汇报');
      expect(context).toContain('标题缩短到十个字。');
      expect(context).toContain('"elementId":"title"');
      expect(body.userMessage).toBe('目标在引用消息里，按这条批注调整标题');
      expect(body.grants).toEqual([
        {
          documentId: 'doc-review',
          version: 3,
          digest: 'a'.repeat(64),
          format: 'pptx',
          slideId: 'slide-1',
          elementId: 'title'
        }
      ]);
      expect(snapshotOfficeReviewAnnotations).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(screen.queryByRole('region', { name: '已引用文件内容' })).toBeNull()
      );
      expect(screen.queryByLabelText('已引用消息')).toBeNull();
      expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(2);
    }
  );

  it('preserves historical reading position until the reader chooses the new progress', async () => {
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '持续跟进项目' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await findAndOpenCollaborationMenu('运行记录');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '邀请协作者' }).hasAttribute('disabled')).toBe(
        false
      )
    );
    const log = screen.getByRole('log', { name: '协作消息' });
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, value: 3000 },
      clientHeight: { configurable: true, value: 400 }
    });
    log.scrollTop = 200;
    fireEvent.scroll(log);
    mocks.conversation.mockReturnValue({
      data: { ...collaborationRunView, updatedAt: '2026-09-05T12:05:00Z' },
      error: null
    });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '草稿' }
    });
    expect(screen.queryByRole('button', { name: /有新进展，回到最新/ })).toBeNull();
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        // Only body-visible publications re-offer the jump; a trace-only
        // activity update must not move the reader.
        planningOutputDeltas: [
          {
            sequence: 1,
            kind: 'message',
            turn: 1,
            text: '已根据新增资料更新结论。',
            createdAt: '2026-09-05T12:06:00Z'
          }
        ]
      },
      error: null
    });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '继续保留草稿' }
    });
    const latest = await screen.findByRole('button', { name: /有新进展，回到最新/ });
    expect(log.scrollTop).toBe(200);
    openCollaborationMenu('用量与成本');
    expect(screen.getByRole('log', { name: '协作消息' })).toBe(log);
    expect(log.scrollTop).toBe(200);
    fireEvent.click(latest);
    expect(log.scrollTop).toBe(3000);
    expect(screen.queryByRole('button', { name: /有新进展，回到最新/ })).toBeNull();
  });

  it('keeps the latest overview when locating an older message and opens that run trace', async () => {
    const completed = {
      ...collaborationRunView,
      runId: 'run-latest',
      collaborationId: 'collab-overview',
      status: 'succeeded' as const,
      presentation: succeededPresentation,
      goal: { ...collaborationRunView.goal, title: '文档修改已完成' },
      result: { answer: '新版文档已交付。' },
      steps: [],
      createdAt: '2026-09-09T01:00:00Z',
      updatedAt: '2026-09-09T01:01:00Z'
    };
    mocks.conversation.mockReturnValue({ data: completed, error: null });
    mocks.collaboration.mockReturnValue({
      data: {
        collaborationId: completed.collaborationId,
        runs: [
          {
            ...completed,
            runId: 'run-older',
            message: '先创建文档',
            goal: { ...completed.goal, title: '旧文档创建' },
            createdAt: '2026-09-08T01:00:00Z',
            updatedAt: '2026-09-08T01:01:00Z'
          },
          { ...completed, message: '继续修改文档' }
        ]
      },
      error: null
    });
    renderPage('/?cid=collab-overview');
    const oldMessage = await screen.findByRole('button', { name: /定位到第 1 条发言/ });
    openCollaborationMenu('运行记录');
    fireEvent.click(oldMessage);
    const overview = screen.getByLabelText('协作概览', { selector: 'div' });
    expect(
      overview.querySelector('[data-progress-run-id]')?.getAttribute('data-progress-run-id')
    ).toBe('run-latest');
    expect(within(overview).queryByText('旧文档创建')).toBeNull();
    expect(within(overview).getByLabelText('任务已交付')).toBeTruthy();
    expect(within(overview).queryByRole('button', { name: '查看轨迹' })).toBeNull();
    const trace = screen.getByRole('log', { name: '协作消息' });
    expect(trace).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '运行轨迹' })).toBeNull();
    await waitFor(() => expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled());
  });

  it('opens the overview only on request and preserves the composer draft while toggling', async () => {
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '检查协作概览' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('banner', { name: '协作页眉' });
    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '保留这段草稿' } });
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    openCollaborationMenu('运行记录');
    expect(screen.getByRole('complementary', { name: '协作详情区' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(input);
    expect((input as HTMLTextAreaElement).value).toBe('保留这段草稿');
    openCollaborationMenu('运行记录');
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(input);
    expect((input as HTMLTextAreaElement).value).toBe('保留这段草稿');
  });

  it('switches between documents and the detail rail without opening a third column or replacing the composer', async () => {
    vi.spyOn(collaborationResourcesApi, 'list').mockResolvedValue({
      data: [],
      total: 0,
      hasMore: false
    });
    const office = {
      officePreviewOpen: false,
      officeModificationAnnotations: [],
      closeOfficePreview: vi.fn(() => {
        office.officePreviewOpen = false;
      })
    };
    mocks.officePreview.mockImplementation(() => office);
    renderPage();
    const input = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(input, { target: { value: '整理项目成果' } });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('banner', { name: '协作页眉' });
    const transcript = screen.getByRole('log', { name: '协作消息' });
    openCollaborationMenu('运行记录');
    expect(screen.getByRole('complementary', { name: '协作详情区' })).toBeTruthy();

    office.officePreviewOpen = true;
    fireEvent.change(input, { target: { value: '正文草稿保留' } });
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    expect(screen.getByRole('main', { name: '智能体工作台' }).className).not.toContain(
      'agent-home-page-with-status'
    );
    expect(screen.getByRole('log', { name: '协作消息' })).toBe(transcript);
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(input);

    office.closeOfficePreview.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '成果' }));
    expect(office.closeOfficePreview).toHaveBeenCalledOnce();
    expect(await screen.findByRole('region', { name: '协作成果' })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    expect((input as HTMLTextAreaElement).value).toBe('正文草稿保留');

    office.officePreviewOpen = true;
    fireEvent.change(input, { target: { value: '继续核对文档' } });
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    office.officePreviewOpen = false;
    fireEvent.change(input, { target: { value: '回到正文继续写' } });
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    expect(screen.getByRole('log', { name: '协作消息', hidden: true })).toBe(transcript);
    expect(screen.getByRole('textbox', { name: '消息输入', hidden: true })).toBe(input);
  });

  it('keeps the transcript and composer mounted across workspace views and reference preview', async () => {
    // Workspace contents now come from the durable resource catalog, not the
    // model's unverified artifact text in a runtime trace.
    vi.spyOn(collaborationResourcesApi, 'list').mockImplementation(async (cid, kind) => ({
      data: [
        {
          ...savedResource,
          collaborationId: cid,
          id: kind === 'artifact' ? 'saved-report' : 'saved-brief',
          kind,
          type: 'document',
          title: kind === 'artifact' ? 'weekly-report' : 'brief.html',
          status: 'completed',
          source: {
            kind: 'attachment',
            id: kind === 'artifact' ? 'attachment-report' : 'attachment-side-1',
            name: kind === 'artifact' ? 'weekly-report.md' : 'brief.html',
            version: 1,
            digest: savedResource.source.digest,
            mediaType: kind === 'artifact' ? 'text/markdown' : 'text/html',
            sizeBytes: 29
          }
        }
      ],
      total: 1,
      hasMore: false
    }));
    mocks.conversation.mockReturnValue({
      data: {
        ...collaborationRunView,
        attachments: [
          {
            id: 'attachment-side-1',
            name: 'brief.html',
            mediaType: 'text/html',
            sizeBytes: 29,
            contentDigest: `sha256:${'a'.repeat(64)}`,
            extractedCharacters: 12,
            truncated: false,
            status: 'ready' as const,
            preview: '# Brief',
            createdAt: '2026-08-20T03:00:00Z'
          }
        ],
        steps: [
          {
            ...collaborationRunView.steps[0],
            agentLoop: {
              status: 'running',
              turns: [
                {
                  number: 1,
                  steps: [
                    {
                      kind: 'plugin',
                      status: 'succeeded',
                      subject: 'memory',
                      operation: 'recall',
                      output: {
                        recall_id: 'recall-1',
                        blocks: [
                          {
                            memory_id: 'mem-side-1',
                            layer: 'collaboration',
                            summary: '客户偏好简洁周报',
                            contributor_user_id: 'user-1',
                            score: 0.9
                          }
                        ]
                      }
                    },
                    {
                      kind: 'artifact',
                      status: 'succeeded',
                      subject: 'files',
                      operation: 'write',
                      output: {
                        path: 'weekly-report.md',
                        mediaType: 'text/markdown',
                        bytes: 32,
                        content: '# 周报'
                      }
                    }
                  ]
                }
              ]
            }
          }
        ]
      },
      error: null
    });
    mocks.attachment.mockReturnValue({
      data: {
        id: 'attachment-side-1',
        name: 'brief.html',
        mediaType: 'text/html',
        sizeBytes: 29,
        content: '# Brief',
        truncated: false
      },
      isLoading: false,
      error: null
    });
    const saveMemory = vi.fn().mockResolvedValue(undefined);
    mocks.collaborationMemory.mockReturnValue({
      data: {
        collaborationId: collaborationRunView.collaborationId,
        documents: [
          {
            entityType: 'collaboration',
            entityId: collaborationRunView.collaborationId,
            label: '周报协作',
            layer: 'collaboration',
            text: '',
            revision: 3,
            updatedAt: '2026-08-20T03:00:00Z',
            canEditText: true,
            canViewPrivate: false,
            canEditPrivate: false,
            privateAvailableToAgents: false
          }
        ],
        contributions: [],
        privateMemoryAvailableToAgents: false
      },
      isLoading: false,
      error: null
    });
    mocks.updateCollaborationMemory.mockReturnValue({
      mutateAsync: saveMemory,
      isPending: false,
      error: null
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '继续整理周报' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await findAndOpenCollaborationMenu('运行记录');
    await screen.findByRole('complementary', { name: '协作详情区' });
    expect(screen.getByRole('button', { name: '协作成员' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '更多' })).toBeTruthy();
    const conversationNode = screen.getByRole('log', { name: '协作消息' });
    const composerNode = screen.getByRole('textbox', { name: '消息输入' });
    fireEvent.change(composerNode, { target: { value: '保留这段未发送的草稿' } });
    fireEvent.click(screen.getByRole('button', { name: '更多' }));
    expect(await screen.findByRole('menuitem', { name: '协作设置' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '更多' }));
    await toggleRunDetails();
    expect(screen.getByRole('log', { name: '协作消息' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '执行结构' })).toBeNull();

    openCollaborationMenu('记忆');
    expect(screen.getByRole('region', { name: '协作记忆' })).toBeTruthy();
    expect(screen.queryByLabelText('记忆贡献')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '点击开始编辑协作记忆' }));
    expect(screen.getByRole('toolbar', { name: '协作记忆格式工具栏' })).toBeTruthy();
    const memoryEditor = screen.getByRole('textbox', { name: '协作记忆内容' });
    fireEvent.focus(memoryEditor);
    fireEvent.blur(memoryEditor, {
      relatedTarget: screen.getByRole('button', { name: '加粗' })
    });
    expect(saveMemory).not.toHaveBeenCalled();
    expect(screen.getByRole('toolbar', { name: '协作记忆格式工具栏' })).toBeTruthy();
    fireEvent.focus(memoryEditor);
    memoryEditor.innerHTML = '<p>更新后的协作记忆</p>';
    fireEvent.input(memoryEditor);
    fireEvent.blur(memoryEditor);
    await waitFor(() =>
      expect(screen.queryByRole('toolbar', { name: '协作记忆格式工具栏' })).toBeNull()
    );
    await waitFor(() =>
      expect(saveMemory).toHaveBeenCalledWith({
        collaborationId: collaborationRunView.collaborationId,
        entityType: 'collaboration',
        entityId: collaborationRunView.collaborationId,
        section: 'text',
        text: '<p>更新后的协作记忆</p>',
        expectedRevision: 3
      })
    );

    fireEvent.click(screen.getByRole('button', { name: '成果' }));
    expect(await screen.findByLabelText('协作成果')).toBeTruthy();
    expect(screen.getByRole('log', { name: '协作消息', hidden: true })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: '消息输入', hidden: true })).toBeTruthy();
    expect(
      screen
        .getByRole('log', { name: '协作消息', hidden: true })
        .closest('.agent-home-continuous-workspace')?.className
    ).toBe('agent-home-continuous-workspace');
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    const artifacts = screen.getByLabelText('协作成果');
    fireEvent.click(
      within(within(artifacts).getByLabelText('全部成果')).getByRole('row', {
        name: '查看成果 weekly-report'
      })
    );
    expect(await within(artifacts).findByRole('heading', { name: 'weekly-report' })).toBeTruthy();
    fireEvent.click(within(artifacts).getByRole('button', { name: '关闭成果详情' }));

    openCollaborationMenu('资料');
    expect(screen.getByRole('log', { name: '协作消息', hidden: true })).toBeTruthy();
    expect(await screen.findByLabelText('协作资料')).toBeTruthy();
    expect(screen.queryByLabelText('协作成果')).toBeNull();
    expect(screen.getByRole('main', { name: '智能体工作台' }).className).toContain(
      'is-members-view'
    );

    openCollaborationMenu('记忆');
    expect(screen.getByRole('region', { name: '协作记忆' })).toBeTruthy();
    expect(screen.getByRole('log', { name: '协作消息', hidden: true })).toBe(conversationNode);
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(composerNode);
    expect((composerNode as HTMLTextAreaElement).value).toBe('保留这段未发送的草稿');
    expect(screen.queryByLabelText('协作资料')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '协作成员' }));
    expect(screen.getByRole('region', { name: '协作成员' })).toBeTruthy();
    expect(screen.getByRole('log', { name: '协作消息', hidden: true })).toBeTruthy();
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    openCollaborationMenu('资料');
    const materialsPanel = screen.getByLabelText('协作资料');
    fireEvent.click(within(materialsPanel).getAllByText('brief.html')[0]);
    fireEvent.click(screen.getByRole('button', { name: '打开资料' }));
    const rail = screen.getByRole('complementary', { name: '协作详情区' });
    expect(await within(rail).findByRole('heading', { name: 'Brief' })).toBeTruthy();
    expect(within(rail).getByRole('button', { name: '下载 brief.html' })).toBeTruthy();
    fireEvent.click(within(rail).getByRole('button', { name: '引用到讨论' }));
    expect(screen.queryByRole('complementary', { name: '协作详情区' })).toBeNull();
    expect(screen.getByRole('textbox', { name: '消息输入' })).toBe(composerNode);
    expect((composerNode as HTMLTextAreaElement).value).toBe('保留这段未发送的草稿');
    expect(screen.getByRole('button', { name: /^移除引用 资料引用：brief.html/ })).toBeTruthy();
  });

  it('sends a submitted entry once after its files are uploaded, keeping every participant', async () => {
    let resolveUpload!: (value: {
      id: string;
      name: string;
      mediaType: string;
      sizeBytes: number;
    }) => void;
    mocks.uploadAttachment().mutateAsync.mockReturnValue(
      new Promise((resolve) => {
        resolveUpload = resolve;
      })
    );
    renderPage({
      pathname: '/agent',
      search: '?prompt=分析材料&contextPolicy=explicit',
      state: {
        sendOnArrival: true,
        files: [new File(['test'], 'test.txt')],
        participants: [
          { id: 'agent-a', kind: 'agent', name: 'A' },
          { id: 'agent-b', kind: 'agent', name: 'B' }
        ]
      }
    });
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    await act(async () =>
      resolveUpload({ id: 'attachment-1', name: 'test.txt', mediaType: 'text/plain', sizeBytes: 4 })
    );
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    expect(mocks.startRun().mutateAsync.mock.calls[0][0]).toMatchObject({
      contextPolicy: 'explicit',
      agentIds: ['agent-a', 'agent-b'],
      attachmentIds: ['attachment-1']
    });
  });

  it.each(['smart', 'new', 'isolated', 'explicit'] as const)(
    'sends %s entry directly without plan review',
    async (policy) => {
      renderPage('/?contextPolicy=' + policy + (policy === 'explicit' ? '&knowledge=kb-one' : ''));
      expect(screen.queryByRole('button', { name: '查看方案' })).toBeNull();
      fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
        target: { value: '直接分析材料' }
      });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
      const request = mocks.startRun().mutateAsync.mock.calls[0][0];
      expect(request.message).toContain('直接分析材料');
      expect(request.contextPolicy).toBe(policy === 'explicit' ? 'explicit' : undefined);
      expect(screen.queryByRole('dialog', { name: '入口方案审查' })).toBeNull();
    }
  );

  it('restores the unsent entry draft after remount and clears it after admission', async () => {
    const draft = {
      mode: 'explicit',
      text: '结合青禾项目整理本周待办',
      references: [{ kind: 'matter', id: 'm1', title: '青禾项目' }],
      knowledgeIds: []
    };
    sessionStorage.setItem('entry-draft:v1:tenant-one:user-zhou', JSON.stringify(draft));
    const first = renderPage();
    expect(await screen.findByRole('button', { name: '超级入口模式：指定模式' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      draft.text
    );
    expect(screen.getByText('青禾项目')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '结合青禾项目整理下周待办' }
    });
    first.unmount();
    renderPage();
    await waitFor(() =>
      expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
        '结合青禾项目整理下周待办'
      )
    );
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() =>
      expect(mocks.startRun().mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          contextPolicy: 'explicit',
          entryContext: [{ kind: 'matter', id: 'm1' }]
        })
      )
    );
    await waitFor(() =>
      expect(sessionStorage.getItem('entry-draft:v1:tenant-one:user-zhou')).toBeNull()
    );
  });

  it('restores an uploaded home attachment after refresh and submits its server identity', async () => {
    const uploaded = {
      id: 'draft-attachment',
      name: '团队安排.md',
      mediaType: 'text/markdown',
      sizeBytes: 24,
      contentDigest: 'sha256:draft',
      extractedCharacters: 8,
      truncated: false,
      status: 'ready' as const,
      createdAt: '2026-09-13T01:00:00Z',
      preview: '安排正文'
    };
    const uploadMutate = vi.fn().mockResolvedValue(uploaded);
    mocks.uploadAttachment.mockReturnValue({
      mutateAsync: uploadMutate,
      isPending: false,
      error: null
    });
    const page = renderPage();
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, {
      target: { files: [new File(['安排正文'], uploaded.name, { type: uploaded.mediaType })] }
    });
    await screen.findByRole('button', { name: '放大附件 团队安排.md' });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '请把团队安排整理成周计划' }
    });
    await waitFor(() =>
      expect(sessionStorage.getItem('entry-draft:v1:tenant-one:user-zhou')).toContain(
        'draft-attachment'
      )
    );
    page.unmount();
    renderPage();
    expect(await screen.findByRole('button', { name: '放大附件 团队安排.md' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      '请把团队安排整理成周计划'
    );
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() =>
      expect(mocks.startRun().mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({ attachmentIds: ['draft-attachment'] })
      )
    );
    expect(uploadMutate).toHaveBeenCalledTimes(1);
  });

  it('keeps an explicit new-entry link independent of a saved reference draft', async () => {
    sessionStorage.setItem(
      'entry-draft:v1:tenant-one:user-zhou',
      JSON.stringify({
        mode: 'explicit',
        text: '已有项目',
        references: [{ kind: 'matter', id: 'm1', title: '旧事项' }],
        knowledgeIds: ['kb-old']
      })
    );
    renderPage('/?contextPolicy=new&prompt=开始独立需求');
    expect(await screen.findByRole('button', { name: '超级入口模式：新建协作' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      '开始独立需求'
    );
    expect(screen.queryByText('旧事项')).toBeNull();
  });

  it('routes a smart request to the matched collaboration and applies its scene', async () => {
    mocks.resolveEntry.mockResolvedValue({
      target: { kind: 'collaboration', id: 'existing-collab' },
      context: [{ kind: 'matter', id: 'reference-matter' }],
      scene: 'analysis',
      reason: '继续同一分析'
    });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '继续分析上周数据' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续这件事' }));
    await waitFor(() =>
      expect(mocks.startRun().mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          collaborationId: 'existing-collab',
          entryScene: 'analysis',
          contextPolicy: 'smart',
          entryContext: [{ kind: 'matter', id: 'reference-matter' }]
        })
      )
    );
    expect(mocks.resolveEntry).toHaveBeenCalledTimes(1);
  });

  it('keeps the confirmed continuation in preparation until admission succeeds', async () => {
    mocks.resolveEntry.mockResolvedValue({
      target: { kind: 'collaboration', id: 'existing-collab' },
      targetInfo: {
        kind: 'collaboration',
        id: 'existing-collab',
        title: '工作日排期计算器',
        canContinue: true
      },
      context: [],
      scene: 'general',
      reason: '沿用已确认的排期'
    });
    let admit!: (value: typeof collaborationRunView) => void;
    mocks.startRun().mutateAsync.mockReturnValue(
      new Promise((resolve) => {
        admit = resolve;
      })
    );
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '团队周五统一停工，请核对原方案的日期，上线仍需批准。' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续这件事' }));
    const preparing = await screen.findByRole('dialog', { name: '正在接续这件事' });
    expect(within(preparing).getByText('工作日排期计算器')).toBeTruthy();
    expect(screen.queryByRole('banner', { name: '协作页眉' })).toBeNull();
    expect(screen.queryByRole('status', { name: '协作历史加载中' })).toBeNull();
    expect(within(preparing).queryByRole('button', { name: '独立开始' })).toBeNull();
    expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1);
    await act(async () => {
      admit({ ...collaborationRunView, collaborationId: 'existing-collab' });
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      within(await screen.findByRole('banner', { name: '协作页眉' })).getByText('工作日排期计算器')
    ).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      ''
    );
  });

  it('retains the home draft after admission failure and reuses the request on retry', async () => {
    mocks.resolveEntry.mockResolvedValue({
      target: { kind: 'collaboration', id: 'existing-collab' },
      context: [],
      scene: 'general',
      reason: '继续原来的会议准备'
    });
    let reject!: (reason: Error) => void;
    const send = mocks.startRun().mutateAsync;
    send.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      })
    );
    renderPage();
    const draft = '帮我整理一份团队协调会议程，留出时间讨论依赖和待确认问题。';
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: draft }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续这件事' }));
    await screen.findByRole('dialog', { name: '正在接续这件事' });
    expect(screen.queryByRole('banner', { name: '协作页眉' })).toBeNull();
    await act(async () => {
      reject(new Error('连接暂时中断'));
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      draft
    );
    expect(screen.queryByRole('banner', { name: '协作页眉' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(await screen.findByRole('button', { name: '继续这件事' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toEqual(send.mock.calls[0][0]);
  });

  it('groups a smart request into a matching matter through its existing collaboration entry', async () => {
    mocks.resolveEntry.mockResolvedValue({
      target: { kind: 'matter', id: 'm1' },
      context: [{ kind: 'collaboration', id: 'reference-collaboration' }],
      scene: 'industry',
      reason: '同一事项'
    });
    mocks
      .startRun()
      .mutateAsync.mockResolvedValue({ ...collaborationRunView, collaborationId: 'matter-collab' });
    const open = vi
      .spyOn(mattersApi, 'openCollaboration')
      .mockResolvedValue({ collaborationId: 'matter-collab' } as never);
    vi.spyOn(mattersApi, 'collaborationContext').mockResolvedValue({
      matters: [{ matter: { matterId: 'm1', state: 'active' } }]
    } as never);
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '继续处理电机故障' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByRole('button', { name: '继续这件事' });
    expect(open).not.toHaveBeenCalled();
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '继续这件事' }));
    await waitFor(() =>
      expect(mocks.startRun().mutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          collaborationId: 'matter-collab',
          matterContext: { matterId: 'm1', referenceOnly: true },
          entryScene: 'industry',
          contextPolicy: 'smart',
          entryContext: [{ kind: 'collaboration', id: 'reference-collaboration' }]
        })
      )
    );
    expect(open).toHaveBeenCalledWith('m1');
    await waitFor(() =>
      expect(sessionStorage.getItem('working-matter:v1:tenant-one:user-zhou:matter-collab')).toBe(
        JSON.stringify({ matterId: 'm1', referenceOnly: true })
      )
    );
  });

  it('keeps the goal on routing failure and retries the same entry identity', async () => {
    mocks.resolveEntry.mockRejectedValueOnce(new Error('入口暂不可用'));
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '整理需求' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await screen.findByText('入口暂不可用');
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      '整理需求'
    );
    fireEvent.click(screen.getByRole('button', { name: '重新识别' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    expect(mocks.resolveEntry.mock.calls[0][0].requestKey).toBe(
      mocks.resolveEntry.mock.calls[1][0].requestKey
    );
  });

  it('recovers routing failure through manual context selection without losing the business draft or sending early', async () => {
    mocks.resolveEntry.mockRejectedValueOnce(new Error('服务暂时不可用'));
    mocks.entryContextOptions.mockResolvedValue({
      items: [
        { kind: 'collaboration', id: 'scheduler', title: '工作日排期计算器', canContinue: true }
      ],
      truncated: false
    });
    renderPage();
    const draft = '团队 9 月 25 日停工，请结合已确认的排期说明日期变化，上线仍需批准。';
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: draft }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    fireEvent.click(await screen.findByRole('button', { name: '选择上下文' }));
    const picker = await screen.findByRole('dialog', { name: '选择上下文' });
    await waitFor(() => expect(mocks.entryContextOptions).toHaveBeenCalledTimes(1));
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '暂时没能核对相关事项' })).toBeNull();
    fireEvent.mouseDown(within(picker).getByRole('combobox', { name: '事项与协作上下文' }));
    fireEvent.click(await screen.findByText('工作日排期计算器'));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: '选择上下文' })).getByRole('button', {
        name: /完\s*成/
      })
    );
    // jsdom does not finish Ant Design's CSS exit animation. The closing
    // state is observable here; actual disappearance is checked in Chrome.
    expect(screen.getByRole('dialog', { name: '选择上下文' }).className).toContain(
      'ant-zoom-leave'
    );
    expect(screen.getByRole('button', { name: '超级入口模式：指定模式' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: '消息输入' }) as HTMLTextAreaElement).value).toBe(
      draft
    );
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    const sent = mocks.startRun().mutateAsync.mock.calls[0][0];
    expect(sent).toMatchObject({
      message: draft,
      contextPolicy: 'explicit',
      entryContext: [{ kind: 'collaboration', id: 'scheduler' }]
    });
    expect(sent.collaborationId).not.toBe('scheduler');
    expect(mocks.resolveEntry).toHaveBeenCalledTimes(1);
  });

  it.each(['running', 'succeeded'] as const)(
    'restores the working matter from a %s run and explicitly leaves it',
    async (status) => {
      sessionStorage.removeItem(
        `working-matter:v1:tenant-one:user-zhou:${collaborationRunView.collaborationId}`
      );
      const run = {
        ...collaborationRunView,
        status,
        presentation:
          status === 'succeeded'
            ? succeededPresentation
            : { ...collaborationRunView.presentation, lifecycle: 'active' as const },
        matterSelection: { matterId: 'working-project', referenceOnly: true }
      };
      mocks.conversation.mockReturnValue({ data: run, error: null, isLoading: false });
      mocks.collaborations.mockReturnValue({
        data: {
          data: [
            {
              collaborationId: run.collaborationId,
              latestRunId: run.runId,
              title: '项目评审准备',
              goal: run.goal,
              status,
              createdAt: run.createdAt,
              updatedAt: run.updatedAt
            }
          ]
        },
        isLoading: false,
        error: null
      });
      const context = {
        collaborationId: run.collaborationId,
        mode: 'matter_selected' as const,
        matters: [
          {
            matter: {
              matterId: 'working-project',
              title: '客服知识库试用',
              kind: 'general',
              state: 'active',
              description: '',
              accountableOwner: { type: 'human', id: 'user-zhou' },
              businessObjectRefs: [],
              factRevision: 1,
              rowVersion: 1
            },
            binding: { bindingId: 'working-project-link' },
            purposeReadiness: 'ready'
          }
        ]
      };
      mocks.matterContext.mockReturnValue({ data: context, error: null, isLoading: false });
      const prepare = vi
        .spyOn(mattersApi, 'collaborationContext')
        .mockResolvedValue(context as never);
      mocks.startRun().mutateAsync.mockResolvedValue({
        accepted: true,
        created: true,
        inputId: 'input-next',
        messageId: 'message-next',
        collaborationId: run.collaborationId,
        sourceRunId: run.runId,
        targetRunId: run.runId,
        delivery: 'next_step',
        status: 'pending'
      });
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: '项目评审准备' }));
      fireEvent.click(
        within(await screen.findByRole('banner', { name: '协作页眉' })).getByRole('button', {
          name: '事项'
        })
      );
      expect(await screen.findByText('当前工作事项')).toBeTruthy();
      expect(screen.getByText(/客服知识库试用 · 参考背景/)).toBeTruthy();
      fireEvent.click(
        within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
          name: '聊天'
        })
      );
      fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
        target: { value: '排期有变化，请按项目最新安排调整评审材料。' }
      });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
      const first = mocks.startRun().mutateAsync.mock.calls[0][0];
      expect(first.matterContext).toEqual(status === 'succeeded' ? run.matterSelection : undefined);
      expect(prepare).toHaveBeenCalledTimes(status === 'succeeded' ? 1 : 0);
      fireEvent.click(
        within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
          name: '事项'
        })
      );
      fireEvent.click(screen.getByRole('checkbox', { name: '将 客服知识库试用 设为当前工作事项' }));
      expect(screen.queryByText('当前工作事项')).toBeNull();
      fireEvent.click(
        within(screen.getByRole('banner', { name: '协作页眉' })).getByRole('button', {
          name: '聊天'
        })
      );
      fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
        target: { value: '接下来聊一下周末阅读计划。' }
      });
      fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
      await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(2));
      const second = mocks.startRun().mutateAsync.mock.calls[1][0];
      expect(second.clearMatterContext).toBe(true);
      expect(second.matterContext).toBeUndefined();
      expect(mocks.resolveEntry).not.toHaveBeenCalled();
    }
  );

  it('requires context in explicit mode and never performs smart routing', async () => {
    renderPage('/?contextPolicy=explicit');
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '根据资料整理' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    expect(await screen.findByRole('dialog', { name: '选择上下文' })).toBeTruthy();
    expect(mocks.startRun().mutateAsync).not.toHaveBeenCalled();
    expect(mocks.resolveEntry).not.toHaveBeenCalled();
  });

  it('keeps selected context references and admission identity when explicit submission is retried', async () => {
    mocks.startRun().mutateAsync.mockRejectedValueOnce(new Error('temporary failure'));
    renderPage({
      pathname: '/',
      search: '?contextPolicy=explicit',
      state: {
        entryContext: [
          {
            kind: 'matter',
            id: 'm1',
            title: '标题',
            summary: '不应作为客户端内容注入',
            canContinue: true
          }
        ]
      }
    });
    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '分析该事项' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '发送消息' }).hasAttribute('disabled')).toBe(false)
    );
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
    await waitFor(() => expect(mocks.startRun().mutateAsync).toHaveBeenCalledTimes(2));
    const [first, second] = mocks
      .startRun()
      .mutateAsync.mock.calls.map((call: unknown[]) => call[0]) as StartCollaborationRunRequest[];
    expect(first.entryContext).toEqual([{ kind: 'matter', id: 'm1' }]);
    expect(second.entryContext).toEqual(first.entryContext);
    expect(second.requestKey).toBe(first.requestKey);
    expect(first.message).not.toContain('不应作为客户端内容注入');
  });

  it('starts conversion through the shared collaboration runtime with purpose metadata', async () => {
    const startMutate = vi.fn().mockResolvedValue({
      ...collaborationRunView,
      collaborationId: 'collab-conversion',
      runId: 'run-conversion',
      status: 'queued'
    });
    mocks.startRun.mockReturnValue({
      mutateAsync: startMutate,
      isPending: false,
      error: null,
      reset: vi.fn()
    });
    render(
      <AntdApp>
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/?purpose=conversion']}>
            <AgentPage
              experience={{
                purpose: 'conversion',
                label: '能力转化',
                greeting: '把来源能力转化成可复用能力',
                description: '在协作里描述需求',
                quickActions: [],
                composerPlaceholder: '描述来源、期望用途或约束…'
              }}
            />
          </MemoryRouter>
        </QueryClientProvider>
      </AntdApp>
    );

    expect(screen.queryByRole('button', { name: '返回能力转化' })).toBeNull();
    expect(screen.queryByText('独立对话创建')).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
      target: { value: '把规范转成技能' }
    });
    fireEvent.click(screen.getByRole('button', { name: '发送消息' }));

    await waitFor(() => expect(startMutate).toHaveBeenCalledTimes(1));
    expect(startMutate.mock.calls[0][0]).toMatchObject({
      purpose: 'conversion',
      message: '把规范转成技能'
    });
    expect(startMutate.mock.calls[0][0]).not.toHaveProperty('targetKind');
    expect(mocks.navigate).toHaveBeenCalledWith('/?purpose=conversion&cid=collab-conversion');
  });
});

async function openCollaboratorList() {
  renderPage();
  fireEvent.change(screen.getByRole('textbox', { name: '消息输入' }), {
    target: { value: '整理协作信息' }
  });
  fireEvent.click(screen.getByRole('button', { name: '发送消息' }));
  const header = await screen.findByRole('banner', { name: '协作页眉' });
  fireEvent.click(within(header).getByRole('button', { name: '协作成员' }));
  return screen.findByLabelText('协作成员列表');
}

function openCollaborationMenu(label: string) {
  fireEvent.click(screen.getByRole('button', { name: '更多' }));
  fireEvent.click(screen.getByRole('menuitem', { name: label }));
}

async function findAndOpenCollaborationMenu(label: string) {
  fireEvent.click(await screen.findByRole('button', { name: '更多' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: label }));
}

function renderPage(path: string | { pathname: string; search?: string; state?: unknown } = '/') {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AntdApp>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/" element={<AgentPage />} />
            <Route path="/agent" element={<AgentPage />} />
          </Routes>
        </MemoryRouter>
      </AntdApp>
    </QueryClientProvider>
  );
}

async function toggleRunDetails() {
  const jump = screen.queryByRole('button', { name: '查看轨迹' });
  if (jump) fireEvent.click(jump);
  expect(await screen.findByRole('log', { name: '协作消息' })).toBeTruthy();
  expect(screen.queryByRole('complementary', { name: '运行轨迹' })).toBeNull();
}
