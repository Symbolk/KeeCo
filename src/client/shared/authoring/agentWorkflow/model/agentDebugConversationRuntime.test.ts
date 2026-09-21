import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  agentExecutionsApi,
  agentLifecycleApi,
  type AgentAuthoringSnapshot,
  type AgentDebugExecutionAdmission,
  type AgentDebugRuntimeRevision,
  type AgentExecutionObservationView,
  type AgentExecutionResultView,
  type AgentExecutionView
} from '@tlaic/shared/api';
import { agentWorkStepsFromObservation } from '@tlaic/shared/agent';
import { AgentDebugConversationRuntime } from './agentDebugConversationRuntime';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const REVISION_DIGEST = `sha256:${'b'.repeat(64)}`;
const PLAN_DIGEST = `sha256:${'c'.repeat(64)}`;

function snapshot(behaviorDigest = DIGEST): AgentAuthoringSnapshot {
  return {
    id: `snapshot-${behaviorDigest.slice(-1)}`,
    agentId: 'agent-1',
    purpose: 'debug',
    behaviorDigest,
    authorityDigest: behaviorDigest,
    workflowBindings: [],
    viewDigest: `sha256:${'d'.repeat(64)}`
  };
}

function revision(behaviorDigest = DIGEST): AgentDebugRuntimeRevision {
  return {
    id: `revision-${behaviorDigest.slice(-1)}`,
    agentId: 'agent-1',
    agentAuthoringSnapshotId: `snapshot-${behaviorDigest.slice(-1)}`,
    behaviorDigest,
    revisionDigest: REVISION_DIGEST,
    executionMode: 'platform',
    memoryConfigured: false,
    triggers: [{ triggerId: 'agent-debug-manual', kind: 'manual' }],
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  };
}

function admission(executionId: string): AgentDebugExecutionAdmission {
  return {
    executionId,
    agentDebugRuntimeRevisionId: 'revision-a',
    runtimeRevisionDigest: REVISION_DIGEST,
    agentPlanDigest: PLAN_DIGEST,
    created: true
  };
}

function execution(id: string, status: AgentExecutionView['status'] = 'succeeded') {
  return {
    id,
    tenantId: 'tenant-1',
    agentId: 'agent-1',
    runtimeRevisionId: 'revision-a',
    runtimeAuthority: 'debug',
    runtimeRevisionDigest: REVISION_DIGEST,
    agentPlanDigest: PLAN_DIGEST,
    triggerId: 'agent-debug-manual',
    triggerKind: 'manual',
    runtimeSessionId: 'session-1',
    conversationId: 'agent-studio:agent-1',
    status,
    failureCode: '',
    deadline: new Date(Date.now() + 60_000).toISOString(),
    attemptCount: 1,
    maxAttempts: 3,
    version: 2,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  } satisfies AgentExecutionView;
}

afterEach(() => vi.restoreAllMocks());

describe('AgentDebugConversationRuntime', () => {
  it('compiles once per saved behavior and creates only a new execution for follow-up turns', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: false
    });
    const createSnapshot = vi
      .spyOn(agentLifecycleApi, 'createAgentDebugSnapshot')
      .mockResolvedValue(snapshot());
    const compile = vi
      .spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision')
      .mockResolvedValue(revision());
    const trigger = vi
      .spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution')
      .mockResolvedValueOnce(admission('execution-1'))
      .mockResolvedValueOnce(admission('execution-2'));
    vi.spyOn(agentExecutionsApi, 'get').mockImplementation(async (id) => execution(id));
    vi.spyOn(agentExecutionsApi, 'getResult').mockImplementation(
      async (id) =>
        ({
          executionId: id,
          payload: { answer: `answer:${id}` }
        }) satisfies AgentExecutionResultView
    );
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });
    const firstActivities: string[] = [];
    const secondActivities: string[] = [];

    const first = await runtime.execute({
      prompt: '第一问',
      turnInstructions: ['请使用简体中文回复。', '文件：需求.md\n内容：\n保留原工具栏'],
      signal: new AbortController().signal,
      onActivity: (value) => firstActivities.push(value)
    });
    const second = await runtime.execute({
      prompt: '追问',
      history: [
        { role: 'user', content: '第一问' },
        { role: 'assistant', content: 'answer:execution-1' }
      ],
      signal: new AbortController().signal,
      onActivity: (value) => secondActivities.push(value)
    });

    expect(first).toEqual({ content: 'answer:execution-1', requestId: 'execution-1' });
    expect(second).toEqual({ content: 'answer:execution-2', requestId: 'execution-2' });
    expect(prepareDraft).toHaveBeenCalledTimes(2);
    expect(createSnapshot).toHaveBeenCalledTimes(1);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveBeenCalledTimes(2);
    expect(trigger.mock.calls.map((call) => call[2].payload)).toEqual([
      { question: '第一问\n\n请使用简体中文回复。\n\n文件：需求.md\n内容：\n保留原工具栏' },
      {
        question: '追问',
        history: [
          { role: 'user', content: '第一问' },
          { role: 'assistant', content: 'answer:execution-1' }
        ]
      }
    ]);
    expect(firstActivities).toEqual(['正在准备这次回答…', '正在理解并处理你的问题…']);
    expect(secondActivities).toEqual(['正在理解并处理你的问题…']);
  });

  it('turns real operations into concise user-readable work steps', () => {
    const observedExecution = execution('execution-visible-work');
    const observation: AgentExecutionObservationView = {
      execution: observedExecution,
      operations: [
        {
          id: 'model-first',
          sequence: 0,
          turn: 0,
          kind: 'model_call',
          status: 'succeeded',
          modelDependencyId: 'internal-model-dependency',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          startedAt: '2026-08-01T00:00:00.000Z',
          completedAt: '2026-08-01T00:00:00.600Z',
          hasResult: true
        },
        {
          id: 'memory-recall',
          sequence: 1,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'plugin-memory',
          operation: 'recall_context',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        },
        {
          id: 'memory-append',
          sequence: 2,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'plugin-memory',
          operation: 'append_message',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        },
        {
          id: 'skill-summary',
          sequence: 3,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'skill-weekly-report',
          operation: 'summarize',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        },
        {
          id: 'tool-search',
          sequence: 4,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'plugin-web-search',
          operation: 'search',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        },
        {
          id: 'model-final',
          sequence: 5,
          turn: 1,
          kind: 'model_call',
          status: 'succeeded',
          modelDependencyId: 'internal-model-dependency',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        }
      ]
    };

    const steps = agentWorkStepsFromObservation(observation);
    const visibleCopy = steps.map(({ title, detail }) => `${title} ${detail ?? ''}`).join(' ');

    expect(steps.map(({ kind, title }) => [kind, title])).toEqual([
      ['reasoning', '理解你的问题'],
      ['memory', '使用会话记忆'],
      ['skill_call', '整理并提炼内容'],
      ['plugin_call', '查找相关资料'],
      ['reasoning', '整理回答']
    ]);
    expect(visibleCopy).toContain('已回忆相关内容，并记住本轮对话');
    expect(visibleCopy).not.toMatch(
      /plugin-memory|skill-weekly-report|plugin-web-search|recall_context|append_message|requestDigest|internal-model/
    );
  });

  it('publishes completed work from the real execution observation', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: false
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue(revision());
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockResolvedValue(
      admission('execution-with-work')
    );
    vi.spyOn(agentExecutionsApi, 'get').mockResolvedValue(execution('execution-with-work'));
    vi.spyOn(agentExecutionsApi, 'getObservation').mockResolvedValue({
      execution: execution('execution-with-work'),
      operations: [
        {
          id: 'model-only',
          sequence: 0,
          turn: 0,
          kind: 'model_call',
          status: 'succeeded',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        }
      ]
    });
    vi.spyOn(agentExecutionsApi, 'getResult').mockResolvedValue({
      executionId: 'execution-with-work',
      payload: { answer: '已经整理好了' }
    });
    const onProcess = vi.fn();
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    const result = await runtime.execute({
      prompt: '帮我整理一下',
      signal: new AbortController().signal,
      onProcess
    });

    expect(onProcess).toHaveBeenCalledWith([
      expect.objectContaining({
        kind: 'reasoning',
        title: '理解并完成回答',
        status: 'done'
      })
    ]);
    expect(result).toMatchObject({
      content: '已经整理好了',
      requestId: 'execution-with-work',
      process: [
        expect.objectContaining({
          kind: 'reasoning',
          title: '理解并完成回答'
        })
      ]
    });
  });

  it('explains a failed answer without exposing runtime failure codes', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: false
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue(revision());
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockResolvedValue(
      admission('execution-failed')
    );
    vi.spyOn(agentExecutionsApi, 'get').mockResolvedValue({
      ...execution('execution-failed', 'failed'),
      failureCode: 'agent_processor_rejected'
    });
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    const error = await runtime
      .execute({ prompt: '请继续', signal: new AbortController().signal })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );

    expect(error).toBeInstanceOf(ApiError);
    expect((error as Error).message).toBe(
      '模型或已配置插件暂时未能完成处理，请检查默认模型凭据后重试'
    );
    expect((error as Error).message).not.toContain('agent_processor_rejected');
  });

  it('turns an internal admission failure into a recoverable conversation message', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: false
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue(revision());
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockRejectedValue(
      new ApiError(500, 'An internal error occurred. [internal_error]', {
        code: 'internal_error'
      })
    );
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    const error = await runtime
      .execute({ prompt: '请继续', signal: new AbortController().signal })
      .then(
        () => undefined,
        (reason: unknown) => reason
      );

    expect(error).toBeInstanceOf(ApiError);
    expect((error as Error).message).toBe('调试服务暂时不可用，请稍后重试');
    expect((error as Error).message).not.toMatch(/internal_error|internal error/i);
  });

  it('maps workflow debug infrastructure codes and preserves a safe diagnostic id', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: false
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue(revision());
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockRejectedValue(
      new ApiError(
        503,
        'internal',
        { code: 'workflow_debug_provider_credential_unavailable' },
        { requestId: 'req-agent-debug-1' }
      )
    );
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await expect(
      runtime.execute({ prompt: '请回答', signal: new AbortController().signal })
    ).rejects.toThrow(
      '模型服务凭据不可用，请检查默认模型凭据 [workflow_debug_provider_credential_unavailable]（诊断编号：req-agent-debug-1）'
    );
  });

  it('recompiles after the saved behavior digest changes', async () => {
    const nextDigest = `sha256:${'e'.repeat(64)}`;
    const prepareDraft = vi
      .fn()
      .mockResolvedValueOnce({
        digest: DIGEST,
        memoryBindings: [],
        sandbox: false
      })
      .mockResolvedValueOnce({
        digest: nextDigest,
        memoryBindings: [],
        sandbox: false
      });
    const createSnapshot = vi
      .spyOn(agentLifecycleApi, 'createAgentDebugSnapshot')
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(snapshot(nextDigest));
    const compile = vi
      .spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision')
      .mockResolvedValueOnce(revision())
      .mockResolvedValueOnce(revision(nextDigest));
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution')
      .mockResolvedValueOnce(admission('execution-1'))
      .mockResolvedValueOnce(admission('execution-2'));
    vi.spyOn(agentExecutionsApi, 'get').mockImplementation(async (id) => execution(id));
    vi.spyOn(agentExecutionsApi, 'getResult').mockImplementation(async (id) => ({
      executionId: id,
      payload: { answer: 'ok' }
    }));
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await runtime.execute({ prompt: '第一问', signal: new AbortController().signal });
    await runtime.execute({ prompt: '修改后的问题', signal: new AbortController().signal });

    expect(createSnapshot).toHaveBeenCalledTimes(2);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it('verifies sandbox compilation and actual memory operations before showing an answer', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [{ id: 'plugin-memory', operations: ['recall_context'] }],
      sandbox: true
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue({
      ...revision(),
      executionMode: 'sandbox',
      memoryConfigured: true
    });
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockResolvedValue(
      admission('execution-memory')
    );
    vi.spyOn(agentExecutionsApi, 'get').mockResolvedValue(execution('execution-memory'));
    vi.spyOn(agentExecutionsApi, 'getResult').mockResolvedValue({
      executionId: 'execution-memory',
      payload: { answer: '记忆已参与' }
    });
    const observe = vi.spyOn(agentExecutionsApi, 'getObservation').mockResolvedValue({
      execution: execution('execution-memory'),
      operations: [
        {
          id: 'memory-recall',
          sequence: 1,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'plugin-memory',
          operation: 'recall_context',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        }
      ]
    });
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await expect(
      runtime.execute({ prompt: '还记得吗？', signal: new AbortController().signal })
    ).resolves.toEqual({ content: '记忆已参与', requestId: 'execution-memory' });
    expect(observe).toHaveBeenCalledWith('execution-memory');
  });

  it('rejects an answer when any configured memory turn operation is missing', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [
        {
          id: 'plugin-memory',
          operations: ['append_message', 'recall_context', 'commit_session']
        }
      ],
      sandbox: false
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue({
      ...revision(),
      memoryConfigured: true
    });
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockResolvedValue(
      admission('execution-incomplete-memory')
    );
    vi.spyOn(agentExecutionsApi, 'get').mockResolvedValue(execution('execution-incomplete-memory'));
    vi.spyOn(agentExecutionsApi, 'getResult').mockResolvedValue({
      executionId: 'execution-incomplete-memory',
      payload: { answer: '不应展示' }
    });
    vi.spyOn(agentExecutionsApi, 'getObservation').mockResolvedValue({
      execution: execution('execution-incomplete-memory'),
      operations: [
        {
          id: 'memory-user-append',
          sequence: 0,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'plugin-memory',
          operation: 'append_message',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        },
        {
          id: 'memory-recall',
          sequence: 1,
          turn: 0,
          kind: 'plugin_call',
          status: 'succeeded',
          pluginBindingId: 'plugin-memory',
          operation: 'recall_context',
          requestDigest: DIGEST,
          resultDigest: REVISION_DIGEST,
          hasResult: true
        }
      ]
    });
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await expect(
      runtime.execute({ prompt: '记住并召回', signal: new AbortController().signal })
    ).rejects.toThrow('本轮没有完成记忆操作 append_message，调试结果已拒绝展示');
  });

  it('rejects a sandbox draft when the compiled runtime is not sandbox-bound', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: true
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue(revision());
    const trigger = vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution');
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await expect(
      runtime.execute({ prompt: '测试沙箱', signal: new AbortController().signal })
    ).rejects.toThrow('调试版本未按草稿要求绑定沙箱执行');
    expect(trigger).not.toHaveBeenCalled();
  });

  it('surfaces an unavailable configured memory service instead of degrading silently', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [
        {
          id: 'plugin-memory',
          operations: ['append_message', 'recall_context', 'commit_session']
        }
      ],
      sandbox: true
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue({
      ...revision(),
      executionMode: 'sandbox',
      memoryConfigured: true
    });
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockRejectedValue(
      new ApiError(503, 'Memory service is not ready for real Agent debug.', {
        code: 'debug_memory_unavailable'
      })
    );
    const poll = vi.spyOn(agentExecutionsApi, 'get');
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await expect(
      runtime.execute({ prompt: '请记住这句话', signal: new AbortController().signal })
    ).rejects.toThrow('记忆服务未就绪，无法执行真实的记忆读写调试');
    expect(poll).not.toHaveBeenCalled();
  });

  it('still triggers execution when crypto.randomUUID is unavailable', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: false
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue(revision());
    const trigger = vi
      .spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution')
      .mockResolvedValue({
        executionId: 'exec-no-uuid',
        agentDebugRuntimeRevisionId: 'revision-1',
        runtimeRevisionDigest: `sha256:${'c'.repeat(64)}`,
        agentPlanDigest: `sha256:${'d'.repeat(64)}`,
        created: true
      });
    vi.spyOn(agentExecutionsApi, 'get').mockResolvedValue({
      id: 'exec-no-uuid',
      status: 'succeeded',
      version: 1
    } as never);
    vi.spyOn(agentExecutionsApi, 'getResult').mockResolvedValue({
      payload: { answer: 'ok' }
    } as never);

    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID');
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      configurable: true,
      value: undefined
    });
    try {
      const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });
      const result = await runtime.execute({
        prompt: '你好',
        signal: new AbortController().signal
      });
      expect(result.content).toBe('ok');
      expect(trigger).toHaveBeenCalledOnce();
      const body = trigger.mock.calls[0]?.[2] as { deliveryKey?: string };
      expect(body.deliveryKey).toMatch(/^agent-studio:agent-1:/);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis.crypto, 'randomUUID', originalDescriptor);
      } else {
        Reflect.deleteProperty(globalThis.crypto as object, 'randomUUID');
      }
    }
  });

  it('surfaces an unavailable sandbox host instead of running in the platform process', async () => {
    const prepareDraft = vi.fn().mockResolvedValue({
      digest: DIGEST,
      memoryBindings: [],
      sandbox: true
    });
    vi.spyOn(agentLifecycleApi, 'createAgentDebugSnapshot').mockResolvedValue(snapshot());
    vi.spyOn(agentLifecycleApi, 'compileAgentDebugRuntimeRevision').mockResolvedValue({
      ...revision(),
      executionMode: 'sandbox'
    });
    vi.spyOn(agentLifecycleApi, 'triggerAgentDebugRuntimeExecution').mockRejectedValue(
      new ApiError(503, 'Sandbox-backed Agent debug runtime is not ready.', {
        code: 'debug_sandbox_unavailable'
      })
    );
    const poll = vi.spyOn(agentExecutionsApi, 'get');
    const runtime = new AgentDebugConversationRuntime({ agentId: 'agent-1', prepareDraft });

    await expect(
      runtime.execute({ prompt: '测试沙箱', signal: new AbortController().signal })
    ).rejects.toThrow('真实沙箱调试宿主未就绪，已拒绝在普通进程中运行');
    expect(poll).not.toHaveBeenCalled();
  });
});
