import {
  foldInputProcessing,
  isRunInputProcessed,
  nativeModelBoundary,
  validNativeModelEntry,
  type CallCorrelationRecord,
  type RunInputRecord,
  type SessionOwnershipRecord
} from '@keeco/harness';
import type { SessionEvent } from '@keeco/harness/runtime/session';
import type { Agent } from '@keeco/harness/runtime/agent';
import { createUserMessage } from '@keeco/harness/runtime/types';
import { nativeRecoveryCallsSettled } from './native-recovery-evidence.js';

/** A process disposal is not user cancellation. Only a settled model cancellation
 * with no tool requests may continue. Every preceding effect must have a known
 * receipt; the new model attempt still passes current binding and run budgets. */
export function resumeHostInterruptedModel(
  agent: Agent,
  ownership: SessionOwnershipRecord,
  inputs: readonly RunInputRecord[],
  calls: readonly CallCorrelationRecord[],
  events: readonly SessionEvent[]
): ReadonlySet<string> | undefined {
  const end = events.findLast((event) => event.type === 'turn/end');
  if (
    end?.type !== 'turn/end' ||
    end.data.reason.kind !== 'aborted' ||
    end.data.reason.reason?.kind !== 'disposed' ||
    !nativeRecoveryCallsSettled(ownership.runId, calls)
  )
    return;
  const boundary = nativeModelBoundary(events);
  const boundaryCallId = `dsh:${ownership.runtimeSessionId}:boundary:${boundary?.seq}`;
  const boundaryEvent = events.find((event) => event.seq === boundary?.seq);
  const queuedNotice =
    boundaryEvent?.type === 'user/message' &&
    boundaryEvent.data.source.kind === 'host-recovery' &&
    !calls.some((row) => row.callId === boundaryCallId)
      ? boundaryEvent.data
      : undefined;
  const call = calls.find(
    (row) =>
      row.callId ===
      (queuedNotice?.source.kind === 'host-recovery' ? queuedNotice.source.callId : boundaryCallId)
  );
  const result = call?.receipt?.result as
    { text?: unknown; reasoning?: unknown; toolCalls?: unknown } | undefined;
  if (
    !call ||
    call.kind !== 'model' ||
    call.writerFence === ownership.writerFence ||
    call.receipt?.outcome !== 'cancelled' ||
    !validNativeModelEntry(call.modelInput) ||
    call.modelInput.entry.phase !== 'entered' ||
    !Array.isArray(result?.toolCalls) ||
    result.toolCalls.length !== 0 ||
    typeof result.text !== 'string' ||
    typeof result.reasoning !== 'string'
  )
    return;
  const processing = foldInputProcessing(events);
  const pending = inputs.filter(
    (row) => !isRunInputProcessed(row) && processing.unresolved.has(row.inputId)
  );
  if (
    !pending.length ||
    pending.some((row) => row.recoveryRequired) ||
    pending.length !== processing.unresolved.size
  )
    return;
  if (queuedNotice) {
    if (
      ![...agent.inbox.nextStep, ...agent.inbox.nextTurn].some(
        (message) => message.id === queuedNotice.id
      )
    )
      agent.inbox.append('next-step', queuedNotice);
    return new Set(pending.map((row) => row.inputId));
  }
  const queued = agent.inbox.nextStep.filter((message) => message.source.kind === 'host-recovery');
  if (
    queued.some(
      (message) => message.source.kind === 'host-recovery' && message.source.callId === call.callId
    )
  )
    return new Set(pending.map((row) => row.inputId));
  const prior = events.filter(
    (event) => event.type === 'user/message' && event.data.source.kind === 'host-recovery'
  );
  if (
    prior.length >= 3 ||
    prior.some(
      (event) =>
        event.type === 'user/message' &&
        event.data.source.kind === 'host-recovery' &&
        event.data.source.callId === call.callId
    )
  )
    return;
  const message = createUserMessage({
    source: {
      kind: 'host-recovery',
      callId: call.callId,
      requestDigest: call.modelInput.requestDigest
    },
    content: [
      {
        type: 'text',
        text: 'The host closed while the previous model request was running. Its cancellation receipt is preserved. Continue the unfinished user request using the saved conversation and completed tool results; do not repeat completed external actions. Current authorization and budgets remain unchanged.'
      }
    ]
  });
  // Publish the new durable request boundary before restoring consumed inputs.
  // The queued notice is a wake token; the loop does not append it again.
  agent.session.append('user/message', message, { surfaceOp: 'append' });
  agent.inbox.append('next-step', message);
  return new Set(pending.map((row) => row.inputId));
}
