import type {
  CollaborationRunObservation,
  OuterRunRecord,
  OuterStatus
} from '../retired-execution/index.js';
import { approvalDecisionDigest } from '../retired-execution/index.js';

/**
 * Pure legacy CollaborationRunView projection, shared by the WS envelopes, the
 * /api/self/v1 REST read models and the unified-session compat layer (US11
 * slice (b)): one function owns the shape the legacy client's runFromValue()
 * accepts — status, presentation, goal, steps, usage and timestamps are all
 * mandatory there, anything else passes through.
 *
 * Extracted verbatim from collaboration-ws.ts so the compat translation never
 * imports the WS module (the WS module imports the compat layer after slice
 * (b)); collaboration-ws re-exports these names for its existing consumers.
 */

const PRESENTATION_BY_STATUS: Record<
  OuterStatus,
  { lifecycle: 'active' | 'waiting' | 'terminal'; stage: number; label: string; activity: string }
> = {
  received: { lifecycle: 'active', stage: 0, label: '已接收', activity: 'admitting' },
  planning: { lifecycle: 'active', stage: 0, label: '正在规划', activity: 'planning' },
  queued: { lifecycle: 'active', stage: 1, label: '已排队', activity: 'scheduling' },
  running: { lifecycle: 'active', stage: 1, label: '正在执行', activity: 'executing' },
  waiting_input: { lifecycle: 'waiting', stage: 2, label: '等待输入', activity: 'waiting' },
  paused: { lifecycle: 'waiting', stage: 2, label: '已暂停', activity: 'paused' },
  interrupted: { lifecycle: 'waiting', stage: 2, label: '已中断', activity: 'interrupted' },
  cancelling: { lifecycle: 'waiting', stage: 2, label: '正在取消', activity: 'cancelling' },
  succeeded: { lifecycle: 'terminal', stage: 3, label: '已完成', activity: 'settled' },
  partial: { lifecycle: 'terminal', stage: 3, label: '部分完成', activity: 'settled' },
  failed: { lifecycle: 'terminal', stage: 3, label: '失败', activity: 'settled' },
  cancelled: { lifecycle: 'terminal', stage: 3, label: '已取消', activity: 'settled' }
};

export interface LegacyOutputDelta {
  sequence: number;
  kind: 'answer' | 'reasoning' | 'message';
  turn: number;
  text: string;
  createdAt: string;
}

/** Which legacy presentation actions each status admits. */
function allowedActions(status: OuterStatus): string[] {
  switch (status) {
    case 'received':
    case 'planning':
    case 'queued':
    case 'running':
      return ['pause', 'cancel'];
    case 'waiting_input':
    case 'cancelling':
      return ['cancel'];
    case 'paused':
      return ['continue', 'cancel'];
    case 'interrupted':
      return ['resume', 'cancel'];
    case 'failed':
      return ['retry'];
    default:
      return [];
  }
}

/**
 * Projects an outer run into the run-view shape the legacy client's
 * runFromValue() accepts: status, presentation, goal, steps, usage and
 * timestamps are all mandatory there, anything else passes through.
 *
 * P06: a pending wait is also projected as the legacy interaction views —
 * approvalRequest for approval waits, inputRequests for input waits — carrying
 * the durable interactionId, the run version as expectedVersion and the
 * server-issued decision digests the client echoes on approval.decide.
 */
export function toLegacyRunView(
  run: OuterRunRecord,
  observation?: CollaborationRunObservation | null,
  answer?: string,
  outputDeltas?: Map<string, LegacyOutputDelta[]>
): Record<string, unknown> {
  const presentation = PRESENTATION_BY_STATUS[run.status];
  const waiting = run.waiting;
  const approval =
    run.status === 'waiting_input' && waiting?.kind === 'approval' && waiting.interactionId
      ? {
          type: 'approval_request',
          status: 'pending',
          interactionId: waiting.interactionId,
          title: waiting.question,
          description: waiting.question,
          details: waiting.nativeCall
            ? [
                { label: '工具', value: waiting.nativeCall.capabilityId },
                { label: '调用', value: waiting.nativeCall.callId }
              ]
            : [],
          ...(waiting.nativeCall
            ? {
                scope: 'operation',
                stepId: waiting.nativeCall.callId,
                review: {
                  operation: waiting.nativeCall.capabilityId,
                  preview: waiting.nativeCall.preview,
                  previewTruncated: waiting.nativeCall.previewTruncated
                }
              }
            : {}),
          expectedVersion: run.version,
          approve: {
            label: '批准',
            decisionKey: 'approve',
            decisionDigest: approvalDecisionDigest({
              runId: run.id,
              interactionId: waiting.interactionId,
              expectedVersion: run.version,
              decisionKey: 'approve'
            })
          },
          reject: {
            label: '拒绝',
            decisionKey: 'reject',
            decisionDigest: approvalDecisionDigest({
              runId: run.id,
              interactionId: waiting.interactionId,
              expectedVersion: run.version,
              decisionKey: 'reject'
            })
          }
        }
      : null;
  const inputRequests =
    waiting && waiting.kind !== 'approval' && waiting.interactionId
      ? [
          {
            type: 'input_request',
            status: 'pending',
            interactionId: waiting.interactionId,
            stepId: '',
            agentName: '',
            prompt: waiting.question,
            options: [],
            expectedVersion: run.version,
            requestedAt: waiting.askedAt,
            deadline: ''
          }
        ]
      : null;
  return {
    collaborationId: run.collaborationId,
    runId: run.id,
    message: run.prompt,
    status: approval ? 'waiting_approval' : run.status,
    collaborationMode: 'adaptive',
    presentation: {
      lifecycle: presentation.lifecycle,
      stage: presentation.stage,
      label: approval ? '等待审批' : presentation.label,
      detail: run.failure ? run.failure.message : '',
      activity: presentation.activity,
      tone: 'neutral',
      allowedActions: allowedActions(run.status)
    },
    ...(run.model ? { modelPreference: run.model.identifier } : {}),
    ...(run.model?.thinkingEffort ? { thinkingEffort: run.model.thinkingEffort } : {}),
    ...(run.model?.speedPreference ? { speedPreference: run.model.speedPreference } : {}),
    ...(run.model?.parameters ? { modelParameters: run.model.parameters } : {}),
    ...(run.model?.parameterProfileRevision
      ? { modelParameterProfileRevision: run.model.parameterProfileRevision }
      : {}),
    goal: { id: run.id, title: run.prompt, outcome: '', successCriteria: [] },
    steps: [],
    usage: { modelCalls: 0, toolCalls: 0, attempts: run.attemptCount },
    ...(observation ?? {}),
    ...(outputDeltas
      ? {
          steps: (observation?.steps ?? []).map((step) => ({
            ...step,
            ...(outputDeltas.get(step.id)?.length
              ? { outputDeltas: outputDeltas.get(step.id) }
              : {})
          })),
          ...(outputDeltas.get('planning')?.length
            ? { planningOutputDeltas: outputDeltas.get('planning') }
            : {})
        }
      : {}),
    ...(run.branches ? { agents: run.branches.map((branch) => branch.agentId) } : {}),
    ...(run.failure ? { failure: run.failure } : {}),
    ...(answer ? { result: { answer } } : {}),
    ...(waiting ? { waitingInput: waiting } : {}),
    ...(approval ? { approvalRequest: approval } : {}),
    ...(inputRequests ? { inputRequests } : {}),
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString()
  };
}
