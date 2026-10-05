import { toModelMessageRole } from '@tlaic/shared/agent/messageRole';
import {
  agentExecutionsApi,
  ApiError,
  createClientCorrelationToken,
  type AgentExecutionView,
  type AgentLaunchContext
} from '@tlaic/shared/api';
import {
  agentWorkStepsFromObservation,
  type AgentProcessStep,
  type AgentRuntimeExecution,
  type AgentStudioPreviewExecutionInput,
  type AgentStudioPreviewExecutionResult
} from '@tlaic/shared/agent';

const terminalStatuses = new Set<AgentExecutionView['status']>([
  'succeeded',
  'failed',
  'cancelled',
  'dead_letter'
]);

function abortError() {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function ensureActive(signal: AbortSignal) {
  if (signal.aborted) throw abortError();
}

function nextPoll(signal: AbortSignal, delayMs: number) {
  ensureActive(signal);
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delayMs);
    function abort() {
      window.clearTimeout(timer);
      reject(abortError());
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

function requestNonce() {
  return createClientCorrelationToken();
}

function executionPayload(input: AgentStudioPreviewExecutionInput) {
  const question = [input.prompt, ...(input.turnInstructions ?? [])]
    .map((value) => value.trim())
    .filter(Boolean)
    .join('\n\n');
  const history = (input.history ?? [])
    .map(({ role, content }) => ({ role: toModelMessageRole(role), content: content.trim() }))
    .filter(({ content }) => content);
  return {
    question,
    ...(history.length > 0 ? { history } : {})
  };
}

export function answerFromAgentResult(payload: unknown): string | undefined {
  if (typeof payload === 'string' && payload.trim()) return payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  for (const key of ['answer', 'output', 'content', 'text']) {
    const value = (payload as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

async function waitForExecution(executionId: string, signal: AbortSignal) {
  while (true) {
    ensureActive(signal);
    const execution = await agentExecutionsApi.get(executionId);
    if (execution.status === 'succeeded') return execution;
    if (terminalStatuses.has(execution.status)) {
      throw new ApiError(502, '智能体未能完成本次请求');
    }
    await nextPoll(signal, 500);
  }
}

export function createNativeAgentRuntime(context: AgentLaunchContext): AgentRuntimeExecution {
  return {
    modelId: `agent:${context.agentId}`,
    modelName: '智能体已配置',
    async execute(
      input: AgentStudioPreviewExecutionInput
    ): Promise<AgentStudioPreviewExecutionResult> {
      ensureActive(input.signal);
      input.onActivity?.('正在处理你的问题…');
      const execution = await agentExecutionsApi.trigger({
        runtimeSessionId: context.runtimeSessionId,
        triggerId: context.triggerId,
        kind: context.triggerKind,
        requestKey: `app-agent:${context.installationId}:${requestNonce()}`,
        payload: executionPayload(input)
      });

      const abort = () => {
        void agentExecutionsApi.cancel(execution.id, execution.version).catch(() => undefined);
      };
      input.signal.addEventListener('abort', abort, { once: true });
      try {
        const completed = await waitForExecution(execution.id, input.signal);
        ensureActive(input.signal);
        // Transcript projection is best-effort on the app surface: the
        // answer must still land when the observation read fails.
        let process: AgentProcessStep[] | undefined;
        if (input.onProcess) {
          try {
            const observation = await agentExecutionsApi.getObservation(completed.id);
            process = agentWorkStepsFromObservation(observation);
            if (process.length > 0) input.onProcess(process);
          } catch {
            process = undefined;
          }
        }
        const result = await agentExecutionsApi.getResult(completed.id);
        const content = answerFromAgentResult(result.payload);
        if (!content) throw new ApiError(502, '智能体没有返回可展示的内容');
        return {
          content,
          requestId: completed.id,
          ...(process?.length ? { process } : {})
        };
      } finally {
        input.signal.removeEventListener('abort', abort);
      }
    }
  };
}
