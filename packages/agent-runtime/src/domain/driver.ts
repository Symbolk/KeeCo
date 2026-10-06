/**
 * Minimal agent-loop driver: pure decision functions over serialized driver state.
 * The service executes the decided actions transactionally; nothing here performs I/O.
 *
 * Driver state is persisted on the run and restored from checkpoints, so a crash
 * resumes without re-deriving model or tool results that the ledger already holds.
 */

export interface DriverTranscriptToolCall {
  /** Model-assigned tool call id, capability name and the verbatim argument payload. */
  id: string;
  name: string;
  arguments: string;
}

export interface DriverTranscriptEntry {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  toolCallId?: string;
  toolName?: string;
  /**
   * Assistant entries since transcript version 2: the model-emitted tool calls
   * verbatim. This is the persistent tool-call contract (R06) — protocol
   * adapters (P04) replay from these records instead of re-deriving arguments,
   * and the ledger's call inputs stay reconcilable against them.
   */
  toolCalls?: DriverTranscriptToolCall[];
}

export interface DriverPendingTool {
  /** Tool call id assigned by the model response; the service maps it to ledger call ids. */
  toolCallId: string;
  name: string;
  arguments: string;
}

export interface DriverState {
  /** Provider identity persisted with the decision state; absent means the legacy default. */
  strategy?: { id: string; version: string };
  /**
   * Transcript/driver contract version. Absent = 1 (pre-contract states still
   * restorable from old checkpoints); 2 adds verbatim tool calls on assistant
   * transcript entries. Writers always emit the current version; readers must
   * tolerate both.
   */
  version?: number;
  iteration: number;
  transcript: DriverTranscriptEntry[];
  pendingTools: DriverPendingTool[];
  phase: 'model' | 'tools' | 'done';
  finalOutput: string | null;
  /** Durable adoption receipts, committed with the transcript under its version CAS. */
  adoptedSteers?: { inputId: string; text: string }[];
  /** Accepted supplements awaiting an actual tool dispatch, without waking the loop. */
  pendingSteers?: { inputId: string; text: string }[];
  /** Only successful plan receipts from this run; never inferred from prose. */
  plan?: { text: string; status: 'pending' | 'in_progress' | 'completed' }[];
  completionRetries?: number;
  completionFailure?: string;
  requireCompletion?: boolean;
  modelRetryCount?: number;
  modelRetryNotBefore?: string;
}

export const DRIVER_STATE_VERSION = 2;

export function initialDriverState(prompt: string): DriverState {
  return {
    version: DRIVER_STATE_VERSION,
    iteration: 0,
    transcript: [{ role: 'user', content: prompt }],
    pendingTools: [],
    phase: 'model',
    finalOutput: null
  };
}

export interface ModelResponse {
  content: string | null;
  /** Provider-supplied reasoning, never part of the public answer transcript. */
  reasoning?: string;
  toolCalls: { id: string; name: string; arguments: string }[];
  /** Token accounting when the provider adapter knows it (P09 metering
   *  consumes this; cancelled/truncated calls still carry what they burned).
   *  Absent for echo/scripted models; the driver loop itself ignores it. */
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
}

export type DriverAction =
  | { action: 'create-model-call'; transcript: DriverTranscriptEntry[]; iteration: number }
  | { action: 'create-tool-calls'; tools: DriverPendingTool[] }
  | { action: 'await-receipts' }
  | { action: 'complete'; output: string }
  | { action: 'fail'; code: string; message: string };

export function nextDriverAction(state: DriverState): DriverAction {
  if (state.completionFailure)
    return { action: 'fail', code: 'task_blocked', message: state.completionFailure };
  if (state.phase === 'done' && state.finalOutput !== null)
    return { action: 'complete', output: state.finalOutput };
  if (state.phase === 'tools') {
    if (state.pendingTools.length > 0)
      return { action: 'create-tool-calls', tools: state.pendingTools };
    return {
      action: 'create-model-call',
      transcript: state.transcript,
      iteration: state.iteration + 1
    };
  }
  return {
    action: 'create-model-call',
    transcript: state.transcript,
    iteration: state.iteration
  };
}

export interface ToolReceiptOutcome {
  toolCallId: string;
  succeeded: boolean;
  output: string;
}

/** Pure decision seam. All IO, authorization and commits stay in AgentRunService. */
export interface AgentDriver {
  readonly id: string;
  readonly version: string;
  initialize(prompt: string): DriverState;
  next(state: DriverState): DriverAction;
  modelSettled(state: DriverState, response: ModelResponse): DriverState;
  toolsSettled(state: DriverState, outcomes: ToolReceiptOutcome[]): DriverState;
}

export const defaultAgentDriver: AgentDriver = {
  id: 'keeco.agent-loop',
  version: '1',
  initialize: initialDriverState,
  next: nextDriverAction,
  modelSettled: applyModelResponse,
  toolsSettled: applyToolReceipts
};

export function applyModelResponse(state: DriverState, response: ModelResponse): DriverState {
  if (response.toolCalls.length > 0) {
    return {
      ...state,
      version: DRIVER_STATE_VERSION,
      iteration: state.iteration + 1,
      phase: 'tools',
      completionRetries: 0,
      pendingTools: response.toolCalls.map((call) => ({
        toolCallId: call.id,
        name: call.name,
        arguments: call.arguments
      })),
      transcript: [
        ...state.transcript,
        {
          role: 'assistant',
          content: response.content ?? '',
          toolName: response.toolCalls.map((c) => c.name).join(','),
          toolCalls: response.toolCalls.map((call) => ({
            id: call.id,
            name: call.name,
            arguments: call.arguments
          }))
        }
      ]
    };
  }
  if (state.requireCompletion || state.plan?.some((step) => step.status !== 'completed')) {
    const retries = state.completionRetries ?? 0;
    return {
      ...state,
      version: DRIVER_STATE_VERSION,
      phase: 'model',
      // The model following a tool round already used iteration+1. Its
      // receipt must not be replayed under the continuation's idempotency key.
      iteration: state.iteration + (state.phase === 'tools' ? 2 : 1),
      completionRetries: retries + 1,
      finalOutput: null,
      transcript: [
        ...state.transcript,
        { role: 'assistant', content: response.content ?? '' },
        {
          role: 'user',
          content:
            'Execution checkpoint: this task has not been finalized. Continue the authorized work with the available tools, and update agent.plan as steps are actually completed. A progress announcement does not finish the task. Do not mark unperformed work completed. If the user explicitly narrowed or deferred earlier work, update the plan to this request and retain deferred items as future work in the final reply; deferred work alone is not a blocker. When agent.finish is available, call it with the verified final answer and status completed, or status blocked with the concrete unresolved blocker. Otherwise finish the recorded plan before answering.'
        }
      ]
    };
  }
  return {
    ...state,
    version: DRIVER_STATE_VERSION,
    phase: 'done',
    finalOutput: response.content ?? ''
  };
}

export function applyToolReceipts(state: DriverState, settled: ToolReceiptOutcome[]): DriverState {
  const byCall = new Map(settled.map((outcome) => [outcome.toolCallId, outcome]));
  const transcript = [...state.transcript];
  let plan = state.plan;
  for (const pending of state.pendingTools) {
    const outcome = byCall.get(pending.toolCallId);
    if (pending.name === 'agent.plan' && outcome?.succeeded) {
      try {
        const value: unknown = JSON.parse(outcome.output);
        const steps = (value as { steps?: unknown } | null)?.steps;
        if (
          Array.isArray(steps) &&
          steps.length > 0 &&
          steps.every((step: unknown) => {
            if (!step || typeof step !== 'object') return false;
            const item = step as Record<string, unknown>;
            return (
              typeof item['text'] === 'string' &&
              ['pending', 'in_progress', 'completed'].includes(String(item['status']))
            );
          })
        )
          plan = steps as NonNullable<DriverState['plan']>;
      } catch {
        // Failed/unparseable receipts cannot clear a previously accepted plan.
      }
    }
    transcript.push({
      role: 'tool',
      content: outcome ? outcome.output : 'tool result unavailable',
      toolCallId: pending.toolCallId,
      toolName: pending.name
    });
  }
  const next = { ...state, ...(plan ? { plan } : {}), pendingTools: [], transcript };
  // A durable human question ends this execution segment. Its answer starts
  // the continuation through Session's input ledger. Sending another model
  // request here lets the completion checkpoint pressure the model into
  // continuing work before the human has answered.
  for (const pending of state.pendingTools) {
    const outcome = byCall.get(pending.toolCallId);
    if (pending.name !== 'session.question' || !outcome?.succeeded) continue;
    try {
      const result = JSON.parse(outcome.output) as {
        questionId?: unknown;
        status?: unknown;
        awaitingHuman?: unknown;
      } | null;
      if (
        typeof result?.questionId === 'string' &&
        result.questionId &&
        result.status === 'asked' &&
        result.awaitingHuman === true
      )
        return { ...next, phase: 'done', finalOutput: '' };
    } catch {
      // An invalid or failed receipt cannot suspend the execution segment.
    }
  }
  // A final plan receipt may share the round, but actual work must already
  // have been observed. Both control receipts must succeed before completion.
  const finish =
    state.pendingTools.filter((tool) => tool.name === 'agent.finish').length === 1 &&
    state.pendingTools.filter((tool) => tool.name === 'agent.plan').length <= 1 &&
    state.pendingTools.every(
      (tool) =>
        ['agent.finish', 'agent.plan'].includes(tool.name) && byCall.get(tool.toolCallId)?.succeeded
    )
      ? byCall.get(state.pendingTools.find((tool) => tool.name === 'agent.finish')!.toolCallId)
      : undefined;
  if (state.requireCompletion && finish?.succeeded) {
    try {
      const result = JSON.parse(finish.output) as {
        status?: string;
        summary?: string;
        steps?: { text: string; status: string }[];
      };
      if (typeof result.summary === 'string' && result.summary.trim()) {
        if (result.status === 'blocked') return { ...next, completionFailure: result.summary };
        if (
          result.status === 'completed' &&
          plan &&
          Array.isArray(result.steps) &&
          result.steps.length === plan.length &&
          result.steps.every(
            (step, index) => step?.text === plan![index]?.text && step?.status === 'completed'
          )
        ) {
          plan = result.steps as NonNullable<DriverState['plan']>;
          next.plan = plan;
        }
        if (result.status === 'completed' && !plan?.some((step) => step.status !== 'completed'))
          return { ...next, phase: 'done', finalOutput: result.summary };
      }
    } catch {
      /* An invalid receipt never authorizes completion. */
    }
  }
  return next;
}

export function isDriverState(value: unknown): value is DriverState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Record<string, unknown>;
  return (
    // Version is optional: pre-contract (v1) states restored from old
    // checkpoints remain valid driver state.
    (state.version === undefined || typeof state.version === 'number') &&
    typeof state.iteration === 'number' &&
    Array.isArray(state.transcript) &&
    Array.isArray(state.pendingTools) &&
    (state.phase === 'model' || state.phase === 'tools' || state.phase === 'done') &&
    (state.finalOutput === null || typeof state.finalOutput === 'string')
  );
}
