import { toModelMessageRole } from '@tlaic/shared/agent/messageRole';
import {
  ApiError,
  apiProblemCode,
  agentExecutionsApi,
  agentLifecycleApi,
  createClientCorrelationToken,
  type AgentDebugRuntimeRevision,
  type AgentExecutionObservationView,
  type AgentExecutionView
} from '@tlaic/shared/api';
import {
  agentWorkStepsFromObservation,
  type AgentStudioPreviewExecutionInput,
  type AgentStudioPreviewExecutionResult
} from '@tlaic/shared/agent';

const TERMINAL_AGENT_EXECUTION_STATUSES = new Set<AgentExecutionView['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'dead_letter'
]);

const DEFAULT_POLL_INTERVAL_MS = 500;

export interface PreparedAgentDebugDraft {
  digest: string;
  memoryBindings: Array<{
    id: string;
    operations: string[];
  }>;
  sandbox: boolean;
}

export interface AgentDebugConversationRuntimeOptions {
  agentId: string;
  prepareDraft: () => Promise<PreparedAgentDebugDraft>;
  pollIntervalMs?: number;
}

interface CachedDebugRevision {
  digest: string;
  revision: AgentDebugRuntimeRevision;
}

function abortError() {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function assertNotAborted(signal: AbortSignal) {
  if (signal.aborted) throw abortError();
}

function waitForNextPoll(signal: AbortSignal, delayMs: number) {
  assertNotAborted(signal);
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', handleAbort);
      resolve();
    }, delayMs);
    function handleAbort() {
      window.clearTimeout(timer);
      reject(abortError());
    }
    signal.addEventListener('abort', handleAbort, { once: true });
  });
}

function problemCode(error: unknown) {
  if (!(error instanceof ApiError) || !error.body || typeof error.body !== 'object') {
    return undefined;
  }
  const code = (error.body as Record<string, unknown>).code;
  return typeof code === 'string' ? code : undefined;
}

function answerFromPayload(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const answer = (payload as Record<string, unknown>).answer;
  return typeof answer === 'string' && answer.trim() ? answer : undefined;
}

function questionFromInput(input: AgentStudioPreviewExecutionInput) {
  return [input.prompt.trim(), ...(input.turnInstructions ?? []).map((value) => value.trim())]
    .filter(Boolean)
    .join('\n\n');
}

function payloadFromInput(input: AgentStudioPreviewExecutionInput) {
  const history = (input.history ?? [])
    .map(({ role, content }) => ({ role: toModelMessageRole(role), content: content.trim() }))
    .filter(({ content }) => content);
  return {
    question: questionFromInput(input),
    ...(history.length > 0 ? { history } : {})
  };
}

function executionFailure(execution: AgentExecutionView) {
  const failureCode = (execution.failureCode ?? '').trim().toLowerCase();
  let status = 502;
  let message = '这次回答暂时没有完成，请稍后重试';

  if (execution.status === 'cancelled') {
    status = 409;
    message = '本次回答已停止';
  } else if (execution.status === 'dead_letter') {
    message = '多次尝试仍未完成，请稍后重试';
  } else if (/deadline|timeout/.test(failureCode)) {
    message = '本次回答用时过长，请重试或简化问题';
  } else if (
    /operation_outcome_unknown|processor|provider|model|plugin|workflow|artifact|sandbox|credential/.test(
      failureCode
    )
  ) {
    message = '模型或已配置插件暂时未能完成处理，请检查默认模型凭据后重试';
  }

  return new ApiError(
    status,
    message,
    failureCode ? { code: failureCode, executionId: execution.id } : undefined
  );
}

function conversationRequestFailure(error: unknown): unknown {
  if (!(error instanceof ApiError)) return error;

  let message: string | undefined;
  const code = apiProblemCode(error);
  const infrastructureMessages: Record<string, string> = {
    workflow_debug_database_unavailable: '工作流草稿或调试快照暂时无法保存，请稍后重试',
    workflow_debug_compile_unavailable: '调试运行时编译失败，请检查具体编译环节',
    workflow_debug_plugin_selection_unavailable: '调试工作流插件选择暂时不可用，请检查插件配置',
    workflow_debug_plugin_default_policy_unavailable:
      '调试工作流默认插件策略不可用，请检查租户插件策略',
    workflow_debug_plugin_selection_store_unavailable:
      '调试工作流插件选择存储不可用，请检查数据库服务',
    workflow_debug_plugin_selection_resolution_failed:
      '调试工作流插件选择解析失败，请检查插件投影和策略',
    workflow_debug_plugin_selection_publish_failed: '调试工作流插件选择发布失败，请稍后重试',
    workflow_debug_deployment_policy_unavailable:
      '调试运行时部署策略暂时不可用，请检查运行环境配置',
    workflow_debug_dependency_unavailable: '工作流依赖暂时无法解析，请检查依赖版本和授权',
    workflow_debug_plugin_binding_unavailable: '工作流插件绑定暂时不可用，请检查插件配置',
    workflow_debug_model_revision_unavailable: '调试工作流使用的模型版本不可用，请检查模型配置',
    workflow_debug_provider_credential_unavailable: '模型服务凭据不可用，请检查默认模型凭据',
    workflow_debug_plugin_composition_unavailable: '调试工作流的插件组合不可用，请检查插件配置',
    workflow_debug_runtime_executor_unavailable: '运行器暂未就绪，请确认 Runtime Executor 已启动',
    workflow_debug_execution_data_unavailable: '执行数据暂时不可用，请稍后重试',
    workflow_debug_result_unavailable: '执行已完成，但结果暂时无法读取，请稍后重试'
  };
  if (code && infrastructureMessages[code]) {
    message = infrastructureMessages[code];
  }
  if (!message && error.status === 0) {
    message = '网络连接暂时不可用，请检查网络后重试';
  } else if (!message && error.status === 401) {
    message = '登录状态已失效，请重新登录后再试';
  } else if (!message && error.status === 403) {
    message = '当前账号没有运行这个智能体的权限';
  } else if (!message && error.status === 404) {
    message = '当前智能体配置已不存在，请刷新页面';
  } else if (!message && error.status === 409) {
    message = '当前配置或会话刚刚发生变化，请保存后重试';
  } else if (!message && error.status === 429) {
    message = '当前请求较多，请稍后重试';
  } else if (!message && error.status >= 500 && (!code || code === 'internal_error')) {
    message = '调试服务暂时不可用，请稍后重试';
  }
  if (!message) return error;

  const diagnostic = error.requestId ? `（诊断编号：${error.requestId}）` : '';
  const codeLabel = code && code !== 'internal_error' ? ` [${code}]` : '';
  return new ApiError(error.status, `${message}${codeLabel}${diagnostic}`, error.body, {
    gatewayCode: error.gatewayCode,
    requestId: error.requestId
  });
}

function verifyCompiledRuntime(
  prepared: PreparedAgentDebugDraft,
  revision: AgentDebugRuntimeRevision
) {
  if (prepared.sandbox && revision.executionMode !== 'sandbox') {
    throw new ApiError(409, '调试版本未按草稿要求绑定沙箱执行，已拒绝启动');
  }
  if (prepared.memoryBindings.length > 0 && !revision.memoryConfigured) {
    throw new ApiError(409, '调试版本没有绑定草稿中的记忆插件，已拒绝启动');
  }
}

const MEMORY_TURN_OPERATION_MINIMUMS = new Map([
  ['append_message', 2],
  ['recall_context', 1],
  ['commit_session', 1]
]);

function verifyMemoryExecution(
  observation: AgentExecutionObservationView,
  memoryBindings: PreparedAgentDebugDraft['memoryBindings']
) {
  if (memoryBindings.length === 0) return;
  const expectedBindings = new Set(memoryBindings.map(({ id }) => id));
  const memoryOperations = observation.operations.filter(
    ({ pluginBindingId, kind }) =>
      kind === 'plugin_call' && Boolean(pluginBindingId && expectedBindings.has(pluginBindingId))
  );
  if (memoryOperations.some(({ status }) => status !== 'succeeded')) {
    throw new ApiError(502, '本轮没有完成记忆读写，调试结果已拒绝展示');
  }
  for (const binding of memoryBindings) {
    const expectedOperations = binding.operations.filter((operation) =>
      MEMORY_TURN_OPERATION_MINIMUMS.has(operation)
    );
    if (expectedOperations.length === 0) {
      throw new ApiError(409, `记忆绑定 ${binding.id} 没有可调试的会话操作`);
    }
    for (const operation of expectedOperations) {
      const completed = memoryOperations.filter(
        (candidate) => candidate.pluginBindingId === binding.id && candidate.operation === operation
      ).length;
      if (completed < (MEMORY_TURN_OPERATION_MINIMUMS.get(operation) ?? 1)) {
        throw new ApiError(502, `本轮没有完成记忆操作 ${operation}，调试结果已拒绝展示`);
      }
    }
  }
}

async function cancelExecution(executionId: string) {
  try {
    const execution = await agentExecutionsApi.get(executionId);
    if (!TERMINAL_AGENT_EXECUTION_STATUSES.has(execution.status)) {
      await agentExecutionsApi.cancel(execution.id, execution.version);
    }
  } catch {
    // Cancellation is best-effort; the local turn is already aborted.
  }
}

async function readExecutionResultWithRetry(executionId: string, signal: AbortSignal) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    assertNotAborted(signal);
    try {
      return await agentExecutionsApi.getResult(executionId);
    } catch (error) {
      if (problemCode(error) !== 'workflow_execution_result_pending' || attempt === 3) {
        throw conversationRequestFailure(error);
      }
      await waitForNextPoll(signal, Math.min(250 * 2 ** attempt, 2_000));
    }
  }
  throw new ApiError(502, '调试结果暂时无法读取');
}

async function pollExecution(executionId: string, signal: AbortSignal, pollIntervalMs: number) {
  while (true) {
    assertNotAborted(signal);
    const execution = await agentExecutionsApi.get(executionId);
    if (execution.status === 'succeeded') return execution;
    if (TERMINAL_AGENT_EXECUTION_STATUSES.has(execution.status)) {
      throw executionFailure(execution);
    }
    await waitForNextPoll(signal, pollIntervalMs);
  }
}

/**
 * Runs Studio chat turns against the immutable Agent debug runtime.
 *
 * The compiled revision is cached by behavior digest. A normal follow-up turn
 * therefore creates only a new AgentExecution; snapshotting and compilation
 * happen again only after the saved draft behavior changes or the revision
 * expires.
 */
export class AgentDebugConversationRuntime {
  private cached?: CachedDebugRevision;
  private initializing?: Promise<CachedDebugRevision>;

  constructor(private readonly options: AgentDebugConversationRuntimeOptions) {}

  invalidate() {
    this.cached = undefined;
    this.initializing = undefined;
  }

  async execute(
    input: AgentStudioPreviewExecutionInput
  ): Promise<AgentStudioPreviewExecutionResult> {
    assertNotAborted(input.signal);
    const prepared = await this.options.prepareDraft();
    const behaviorDigest = prepared.digest.trim();
    if (!behaviorDigest) {
      throw new ApiError(409, '草稿尚未保存，无法启动真实调试');
    }

    let revision = await this.ensureRevision(prepared, input);
    let admission;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assertNotAborted(input.signal);
      const trigger = revision.revision.triggers.find(({ kind }) => kind === 'manual');
      if (!trigger) throw new ApiError(409, '调试版本没有可用的手动触发器');
      input.onActivity?.('正在理解并处理你的问题…');
      try {
        admission = await agentLifecycleApi.triggerAgentDebugRuntimeExecution(
          this.options.agentId,
          revision.revision.id,
          {
            triggerId: trigger.triggerId,
            kind: 'manual',
            deliveryKey: `agent-studio:${this.options.agentId}:${createClientCorrelationToken()}`,
            payload: payloadFromInput(input)
          }
        );
        break;
      } catch (error) {
        if (attempt === 0 && problemCode(error) === 'debug_runtime_revision_expired') {
          this.invalidate();
          revision = await this.ensureRevision(prepared, input);
          continue;
        }
        if (
          prepared.memoryBindings.length > 0 &&
          problemCode(error) === 'debug_memory_unavailable'
        ) {
          throw new ApiError(503, '记忆服务未就绪，无法执行真实的记忆读写调试');
        }
        if (problemCode(error) === 'debug_sandbox_unavailable') {
          throw new ApiError(503, '真实沙箱调试宿主未就绪，已拒绝在普通进程中运行');
        }
        throw conversationRequestFailure(error);
      }
    }
    if (!admission) throw new ApiError(502, '智能体调试执行未能启动');

    const handleAbort = () => void cancelExecution(admission.executionId);
    input.signal.addEventListener('abort', handleAbort, { once: true });
    let execution: AgentExecutionView;
    try {
      execution = await pollExecution(
        admission.executionId,
        input.signal,
        this.options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
      );
    } catch (error) {
      throw conversationRequestFailure(error);
    } finally {
      input.signal.removeEventListener('abort', handleAbort);
    }
    assertNotAborted(input.signal);
    let observation: AgentExecutionObservationView | undefined;
    if (prepared.memoryBindings.length > 0 || input.onProcess) {
      try {
        observation = await agentExecutionsApi.getObservation(execution.id);
      } catch (error) {
        if (prepared.memoryBindings.length > 0) throw conversationRequestFailure(error);
      }
    }
    if (observation) verifyMemoryExecution(observation, prepared.memoryBindings);
    const process =
      input.onProcess && observation ? agentWorkStepsFromObservation(observation) : undefined;
    if (process?.length) input.onProcess?.(process);
    const result = await readExecutionResultWithRetry(execution.id, input.signal);
    const content = answerFromPayload(result.payload);
    if (!content) throw new ApiError(502, '智能体调试返回了空回答');
    return {
      content,
      requestId: execution.id,
      ...(process?.length ? { process } : {})
    };
  }

  private async ensureRevision(
    prepared: PreparedAgentDebugDraft,
    input: AgentStudioPreviewExecutionInput
  ): Promise<CachedDebugRevision> {
    const behaviorDigest = prepared.digest.trim();
    const cached = this.cached;
    if (cached?.digest === behaviorDigest && Date.parse(cached.revision.expiresAt) > Date.now()) {
      verifyCompiledRuntime(prepared, cached.revision);
      return cached;
    }
    if (this.initializing) {
      const pending = await this.initializing;
      if (pending.digest === behaviorDigest) {
        verifyCompiledRuntime(prepared, pending.revision);
        return pending;
      }
    }

    input.onActivity?.('正在准备这次回答…');
    const initializing = (async () => {
      const snapshot = await agentLifecycleApi.createAgentDebugSnapshot(this.options.agentId);
      if (snapshot.behaviorDigest !== behaviorDigest) {
        throw new ApiError(409, '草稿在准备调试时发生了变化，请重新发送');
      }
      const revision = await agentLifecycleApi.compileAgentDebugRuntimeRevision(
        this.options.agentId,
        snapshot.id,
        { providerMode: 'real' }
      );
      verifyCompiledRuntime(prepared, revision);
      const next = { digest: behaviorDigest, revision };
      this.cached = next;
      return next;
    })();
    this.initializing = initializing;
    try {
      return await initializing;
    } finally {
      if (this.initializing === initializing) this.initializing = undefined;
    }
  }
}
